// widgetbench: a minimal, deterministic browser + TelegramWidget stub, written in plain ES2023 so that it runs in any
// engine. SPDX-License-Identifier: GPL-3.0-or-later. Host protocol (all plain evals): __boot(html), the scripts from __scripts(), the inline handlers
// from __inlineHandlers() bound with __bindInline(i, fn), __fireLoad(), __tick(ms) per frame, __interact(),
// __fireTg(type, data), __snapshot().
(function (G) {
  'use strict';
  const EPOCH = 1796083200000; // 2026-12-01T00:00:00Z
  const clock = { now: 0 };
  const errors = []; // 'where: ErrorName' (hashed: comparable across engines)
  const messages = []; // the engine's own message texts (not hashed: V8 and NeonJS word them differently)
  const logs = [];
  const stats = { canvasCmds: 0, timersFired: 0, rafFired: 0, mutations: 0, tgCalls: [] };
  function recordError(where, e) {
    if (errors.length < 50) { errors.push(where + ': ' + (e && e.name ? e.name : typeof e)); messages.push(e && e.message !== undefined ? String(e.message) : String(e)); }
  }
  const defineFailures = [];
  function def(target, props) {
    for (const k of Object.keys(props)) {
      try { Object.defineProperty(target, k, { value: props[k], writable: true, configurable: true, enumerable: false }); }
      catch (e) { try { target[k] = props[k]; } catch (e2) { defineFailures.push(k); } }
    }
  }
  function guard(where, fn, self, args) {
    try { return fn.apply(self, args); } catch (e) { recordError(where, e); }
  }

  // ---- determinism ------------------------------------------------------------------------------------------------
  let seed = 0x9e3779b9 | 0;
  function rnd() { // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  Math.random = rnd;
  const RealDate = Date;
  function FakeDate(...a) {
    if (!new.target) return new RealDate(EPOCH + clock.now).toString();
    return a.length ? new RealDate(...a) : new RealDate(EPOCH + clock.now);
  }
  FakeDate.prototype = RealDate.prototype;
  FakeDate.now = () => EPOCH + Math.floor(clock.now);
  FakeDate.UTC = RealDate.UTC;
  FakeDate.parse = RealDate.parse;
  Object.defineProperty(RealDate.prototype, 'constructor', { value: FakeDate, writable: true, configurable: true });
  def(G, { Date: FakeDate, performance: { now: () => clock.now, timeOrigin: EPOCH, mark() {}, measure() {} } });

  // ---- events -----------------------------------------------------------------------------------------------------
  class Event {
    constructor(type, init) {
      init = init || {};
      this.type = String(type); this.bubbles = !!init.bubbles; this.cancelable = !!init.cancelable;
      this.composed = !!init.composed; this.defaultPrevented = false; this.target = null; this.currentTarget = null;
      this.eventPhase = 0; this.timeStamp = clock.now; this.isTrusted = false; this._stop = false; this._stopNow = false;
    }
    preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
    stopPropagation() { this._stop = true; }
    stopImmediatePropagation() { this._stop = true; this._stopNow = true; }
    composedPath() { const p = []; for (let n = this.target; n; n = n.parentNode) p.push(n); p.push(G); return p; }
  }
  class CustomEvent extends Event { constructor(t, i) { super(t, i); this.detail = i && i.detail !== undefined ? i.detail : null; } }
  class UIEvent extends Event { constructor(t, i) { super(t, i); this.detail = (i && i.detail) || 0; this.view = G; } }
  class MouseEvent extends UIEvent {
    constructor(t, i) {
      super(t, i); i = i || {};
      this.clientX = i.clientX || 0; this.clientY = i.clientY || 0; this.pageX = this.clientX; this.pageY = this.clientY;
      this.offsetX = i.offsetX || 0; this.offsetY = i.offsetY || 0; this.screenX = this.clientX; this.screenY = this.clientY;
      this.button = i.button || 0; this.buttons = i.buttons || 0; this.movementX = 0; this.movementY = 0;
      this.altKey = false; this.ctrlKey = false; this.metaKey = false; this.shiftKey = false; this.relatedTarget = null;
    }
  }
  class PointerEvent extends MouseEvent {
    constructor(t, i) {
      super(t, i); i = i || {};
      this.pointerId = i.pointerId || 1; this.pointerType = i.pointerType || 'touch'; this.isPrimary = true;
      this.width = 1; this.height = 1; this.pressure = 0.5;
    }
  }
  class EventTarget {
    constructor() { this._l = null; }
    addEventListener(type, fn, opt) {
      if (!fn) return;
      const l = this._l || (this._l = Object.create(null));
      const arr = l[type] || (l[type] = []);
      const capture = typeof opt === 'boolean' ? opt : !!(opt && opt.capture);
      if (arr.some(x => x.fn === fn && x.capture === capture)) return;
      arr.push({ fn, capture, once: !!(opt && typeof opt === 'object' && opt.once) });
      if (opt && typeof opt === 'object' && opt.signal && opt.signal.addEventListener) {
        opt.signal.addEventListener('abort', () => this.removeEventListener(type, fn, opt));
      }
    }
    removeEventListener(type, fn, opt) {
      const arr = this._l && this._l[type];
      if (!arr) return;
      const capture = typeof opt === 'boolean' ? opt : !!(opt && opt.capture);
      const i = arr.findIndex(x => x.fn === fn && x.capture === capture);
      if (i >= 0) arr.splice(i, 1);
    }
    _fire(ev, phase) {
      ev.currentTarget = this;
      const arr = this._l && this._l[ev.type];
      if (arr) {
        for (const x of arr.slice()) {
          if (phase === 1 && !x.capture) continue;
          if (phase === 3 && x.capture) continue;
          if (x.once) this.removeEventListener(ev.type, x.fn, x.capture);
          if (typeof x.fn === 'function') guard('listener ' + ev.type, x.fn, this, [ev]);
          else if (x.fn && typeof x.fn.handleEvent === 'function') guard('listener ' + ev.type, x.fn.handleEvent, x.fn, [ev]);
          if (ev._stopNow) break;
        }
      }
      const h = this['_on' + ev.type];
      if (phase !== 1 && typeof h === 'function') {
        const r = guard('on' + ev.type, h, this, [ev]);
        if (r === false) ev.preventDefault();
      }
    }
    dispatchEvent(ev) {
      ev.target = this;
      const path = [];
      for (let n = this.parentNode; n; n = n.parentNode) path.push(n);
      if (this.nodeType && path.length && path[path.length - 1] === document) path.push(windowTarget);
      for (let i = path.length - 1; i >= 0 && !ev._stop; i--) { ev.eventPhase = 1; path[i]._fire(ev, 1); }
      if (!ev._stop) { ev.eventPhase = 2; this._fire(ev, 2); }
      if (ev.bubbles) for (let i = 0; i < path.length && !ev._stop; i++) { ev.eventPhase = 3; path[i]._fire(ev, 3); }
      ev.currentTarget = null; ev.eventPhase = 0;
      return !ev.defaultPrevented;
    }
  }
  const EVENT_PROPS = ['click', 'dblclick', 'load', 'error', 'input', 'change', 'pointerdown', 'pointerup', 'pointermove',
    'pointercancel', 'pointerenter', 'pointerleave', 'pointerover', 'pointerout', 'mousedown', 'mouseup', 'mousemove',
    'mouseenter', 'mouseleave', 'mouseover', 'mouseout', 'contextmenu', 'toggle', 'animationend', 'animationstart',
    'animationiteration', 'transitionend', 'touchstart', 'touchmove', 'touchend', 'keydown', 'keyup', 'resize',
    'visibilitychange', 'submit', 'wheel', 'scroll', 'focus', 'blur'];
  function defineOnProps(proto) {
    for (const t of EVENT_PROPS) {
      Object.defineProperty(proto, 'on' + t, {
        get() { return this['_on' + t] || null; }, set(v) { this['_on' + t] = typeof v === 'function' ? v : null; },
        configurable: true,
      });
    }
  }

  // ---- style --------------------------------------------------------------------------------------------------------
  const kebab = s => s.startsWith('--') ? s : s.replace(/^(webkit|moz|ms)(?=[A-Z])/, '-$1').replace(/[A-Z]/g, m => '-' + m.toLowerCase());
  function makeStyle(el) {
    const decl = new Map();
    const api = {
      setProperty(n, v, prio) { n = String(n).trim(); if (v === null || v === '' || v === undefined) decl.delete(n); else decl.set(n, String(v) + (prio === 'important' ? ' !important' : '')); el && el._mut(); },
      getPropertyValue(n) { return decl.get(String(n).trim()) || ''; },
      removeProperty(n) { const o = decl.get(n) || ''; decl.delete(n); el && el._mut(); return o; },
      getPropertyPriority() { return ''; },
      item(i) { return [...decl.keys()][i] || ''; },
      get length() { return decl.size; },
      get cssText() { return [...decl].map(([k, v]) => k + ': ' + v + ';').join(' '); },
      set cssText(t) {
        decl.clear();
        for (const part of String(t).split(';')) {
          const i = part.indexOf(':'); if (i < 0) continue;
          const k = part.slice(0, i).trim(); const v = part.slice(i + 1).trim();
          if (k && v) decl.set(k.startsWith('--') ? k : k.toLowerCase(), v);
        }
        el && el._mut();
      },
    };
    return new Proxy(api, {
      get(t, p) {
        if (typeof p !== 'string' || p in t) return t[p];
        if (/^\d+$/.test(p)) return t.item(+p);
        return decl.get(kebab(p)) || '';
      },
      set(t, p, v) {
        if (typeof p !== 'string') return true;
        if (p === 'cssText') { t.cssText = v; return true; }
        t.setProperty(kebab(p), v); return true;
      },
      has(t, p) { return true; },
    });
  }

  // ---- DOM ----------------------------------------------------------------------------------------------------------
  const SVG_NS = 'http://www.w3.org/2000/svg', HTML_NS = 'http://www.w3.org/1999/xhtml';
  const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
  const RAW = new Set(['script', 'style', 'textarea', 'title']);
  let nodeCount = 0;
  class Node extends EventTarget {
    constructor(type, doc) { super(); this.nodeType = type; this.parentNode = null; this.childNodes = []; this.ownerDocument = doc || null; nodeCount++; }
    get parentElement() { const p = this.parentNode; return p && p.nodeType === 1 ? p : null; }
    get firstChild() { return this.childNodes[0] || null; }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
    get nextSibling() { const p = this.parentNode; if (!p) return null; return p.childNodes[p.childNodes.indexOf(this) + 1] || null; }
    get previousSibling() { const p = this.parentNode; if (!p) return null; return p.childNodes[p.childNodes.indexOf(this) - 1] || null; }
    get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === document; }
    hasChildNodes() { return this.childNodes.length > 0; }
    _mut() { stats.mutations++; }
    _adopt(n) {
      if (n.nodeType === 11) { const kids = n.childNodes.slice(); for (const k of kids) n.removeChild(k); return kids; }
      if (n.parentNode) n.parentNode.removeChild(n);
      return [n];
    }
    appendChild(n) { return this.insertBefore(n, null); }
    insertBefore(n, ref) {
      if (!(n instanceof Node)) throw new TypeError("Failed to execute 'insertBefore': parameter 1 is not of type 'Node'.");
      if (n === this || (n.contains && n.contains(this))) throw new DOMException('HierarchyRequestError', 'HierarchyRequestError');
      const kids = this._adopt(n);
      let i = ref ? this.childNodes.indexOf(ref) : this.childNodes.length;
      if (i < 0) throw new DOMException('NotFoundError', 'NotFoundError');
      for (const k of kids) { k.parentNode = this; this.childNodes.splice(i++, 0, k); }
      this._mut();
      return n;
    }
    removeChild(n) {
      const i = this.childNodes.indexOf(n);
      if (i < 0) throw new DOMException('NotFoundError', 'NotFoundError');
      this.childNodes.splice(i, 1); n.parentNode = null; this._mut(); return n;
    }
    replaceChild(n, old) { this.insertBefore(n, old); return this.removeChild(old); }
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
    _nodes(args) { return args.map(a => a instanceof Node ? a : document.createTextNode(String(a))); }
    append(...a) { for (const n of this._nodes(a)) this.appendChild(n); }
    prepend(...a) { const f = this.firstChild; for (const n of this._nodes(a)) this.insertBefore(n, f); }
    before(...a) { const p = this.parentNode; if (p) for (const n of this._nodes(a)) p.insertBefore(n, this); }
    after(...a) { const p = this.parentNode; if (!p) return; let ref = this.nextSibling; for (const n of this._nodes(a)) p.insertBefore(n, ref); }
    replaceWith(...a) { const p = this.parentNode; if (!p) return; const ref = this.nextSibling; p.removeChild(this); for (const n of this._nodes(a)) p.insertBefore(n, ref); }
    replaceChildren(...a) { for (const c of this.childNodes.slice()) this.removeChild(c); this.append(...a); }
    contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
    get textContent() {
      if (this.nodeType === 3 || this.nodeType === 8) return this.data;
      let s = ''; for (const c of this.childNodes) if (c.nodeType !== 8) s += c.textContent; return s;
    }
    set textContent(v) {
      if (this.nodeType === 3 || this.nodeType === 8) { this.data = String(v); this._mut(); return; }
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes = [];
      v = v === null || v === undefined ? '' : String(v);
      if (v) this.appendChild(new Text(v, this.ownerDocument));
      this._mut();
    }
    get nodeValue() { return this.nodeType === 3 || this.nodeType === 8 ? this.data : null; }
    cloneNode(deep) {
      let c;
      if (this.nodeType === 3) c = new Text(this.data, this.ownerDocument);
      else if (this.nodeType === 8) c = new Comment(this.data, this.ownerDocument);
      else if (this.nodeType === 11) c = new DocumentFragment(this.ownerDocument);
      else { c = makeElement(this.localName, this.namespaceURI); for (const [k, v] of this._attrs) c.setAttribute(k, v); }
      if (deep) for (const k of this.childNodes) c.appendChild(k.cloneNode(true));
      return c;
    }
  }
  class Text extends Node {
    constructor(d, doc) { super(3, doc || G.document); this.data = String(d === undefined ? '' : d); }
    get nodeName() { return '#text'; }
    get length() { return this.data.length; }
    get wholeText() { return this.data; }
  }
  class Comment extends Node {
    constructor(d, doc) { super(8, doc || G.document); this.data = String(d === undefined ? '' : d); }
    get nodeName() { return '#comment'; }
  }
  class DOMTokenList {
    constructor(el) { this._el = el; }
    _get() { return (this._el.getAttribute('class') || '').split(/\s+/).filter(Boolean); }
    _set(a) { this._el.setAttribute('class', a.join(' ')); }
    get length() { return this._get().length; }
    get value() { return this._el.getAttribute('class') || ''; }
    item(i) { return this._get()[i] || null; }
    contains(c) { return this._get().includes(String(c)); }
    add(...cs) { const a = this._get(); for (const c of cs) if (!a.includes(String(c))) a.push(String(c)); this._set(a); }
    remove(...cs) { const s = cs.map(String); this._set(this._get().filter(x => !s.includes(x))); }
    toggle(c, force) {
      c = String(c); const has = this.contains(c);
      const want = force === undefined ? !has : !!force;
      if (want && !has) this.add(c); else if (!want && has) this.remove(c);
      return want;
    }
    replace(a, b) { const arr = this._get(); const i = arr.indexOf(a); if (i < 0) return false; arr[i] = b; this._set(arr); return true; }
    forEach(f, t) { this._get().forEach(f, t); }
    [Symbol.iterator]() { return this._get()[Symbol.iterator](); }
    toString() { return this.value; }
  }
  function rectOf(el) {
    const st = el._style;
    const px = v => { const m = /^(-?[\d.]+)px$/.exec(v || ''); return m ? +m[1] : NaN; };
    let w = px(st && st.width); if (isNaN(w)) w = +el.getAttribute('width') || (el.localName === 'canvas' ? 300 : 320);
    let h = px(st && st.height); if (isNaN(h)) h = +el.getAttribute('height') || (el.localName === 'canvas' ? 150 : 24);
    return { x: 0, y: 0, left: 0, top: 0, width: w, height: h, right: w, bottom: h, toJSON() { return this; } };
  }
  class Element extends Node {
    constructor(localName, ns) {
      super(1, G.document);
      this.namespaceURI = ns || HTML_NS;
      this.localName = ns === SVG_NS ? String(localName) : String(localName).toLowerCase();
      this._attrs = new Map(); this._style = null; this._ds = null; this._cl = null;
      this.scrollTop = 0; this.scrollLeft = 0; this._value = undefined; this.checked = false;
    }
    get tagName() { return this.namespaceURI === HTML_NS ? this.localName.toUpperCase() : this.localName; }
    get nodeName() { return this.tagName; }
    get id() { return this.getAttribute('id') || ''; }
    set id(v) { this.setAttribute('id', v); }
    get className() { return this.getAttribute('class') || ''; }
    set className(v) { this.setAttribute('class', v); }
    get classList() { return this._cl || (this._cl = new DOMTokenList(this)); }
    get title() { return this.getAttribute('title') || ''; }
    set title(v) { this.setAttribute('title', v); }
    get hidden() { return this.hasAttribute('hidden'); }
    set hidden(v) { this.toggleAttribute('hidden', !!v); }
    get disabled() { return this.hasAttribute('disabled'); }
    set disabled(v) { this.toggleAttribute('disabled', !!v); }
    get open() { return this.hasAttribute('open'); }
    set open(v) { this.toggleAttribute('open', !!v); }
    get href() { return this.getAttribute('href') || ''; }
    set href(v) { this.setAttribute('href', v); }
    get src() { return this.getAttribute('src') || ''; }
    set src(v) { this.setAttribute('src', v); if (this.localName === 'img') setTimeout(() => this.dispatchEvent(new Event('load')), 1); }
    get value() { return this._value !== undefined ? this._value : (this.getAttribute('value') || ''); }
    set value(v) { this._value = String(v); }
    get width() { return this.localName === 'canvas' || this.localName === 'img' ? (+this.getAttribute('width') || (this.localName === 'canvas' ? 300 : 0)) : undefined; }
    set width(v) { this.setAttribute('width', String(Math.floor(+v || 0))); }
    get height() { return this.localName === 'canvas' || this.localName === 'img' ? (+this.getAttribute('height') || (this.localName === 'canvas' ? 150 : 0)) : undefined; }
    set height(v) { this.setAttribute('height', String(Math.floor(+v || 0))); }
    get naturalWidth() { return 16; }
    get naturalHeight() { return 16; }
    get complete() { return true; }
    get style() { return this._style || (this._style = makeStyle(this)); }
    set style(v) { this.style.cssText = v; }
    get dataset() {
      if (this._ds) return this._ds;
      const el = this;
      const toAttr = p => 'data-' + p.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
      return this._ds = new Proxy({}, {
        get(t, p) { if (typeof p !== 'string') return undefined; const v = el.getAttribute(toAttr(p)); return v === null ? undefined : v; },
        set(t, p, v) { el.setAttribute(toAttr(String(p)), String(v)); return true; },
        deleteProperty(t, p) { el.removeAttribute(toAttr(String(p))); return true; },
        has(t, p) { return el.hasAttribute(toAttr(String(p))); },
        ownKeys() { return [...el._attrs.keys()].filter(k => k.startsWith('data-')).map(k => k.slice(5).replace(/-([a-z])/g, (m, c) => c.toUpperCase())); },
        getOwnPropertyDescriptor(t, p) { const v = el.getAttribute(toAttr(String(p))); return v === null ? undefined : { value: v, enumerable: true, configurable: true, writable: true }; },
      });
    }
    getAttribute(n) { n = String(n); if (this.namespaceURI === HTML_NS) n = n.toLowerCase(); return this._attrs.has(n) ? this._attrs.get(n) : (n === 'style' && this._style ? this._style.cssText || null : null); }
    getAttributeNS(ns, n) { return this.getAttribute(n); }
    setAttribute(n, v) {
      n = String(n); if (this.namespaceURI === HTML_NS) n = n.toLowerCase();
      v = String(v);
      if (n === 'style') { this.style.cssText = v; }
      this._attrs.set(n, v);
      if (n.startsWith('on')) inlinePending.push([this, n, v]);
      this._mut();
    }
    setAttributeNS(ns, n, v) { this.setAttribute(n, v); }
    removeAttribute(n) { n = String(n).toLowerCase(); this._attrs.delete(n); if (n === 'style' && this._style) this._style.cssText = ''; this._mut(); }
    hasAttribute(n) { return this._attrs.has(String(n).toLowerCase()) || (n === 'style' && !!this._style && this._style.length > 0); }
    toggleAttribute(n, force) {
      const has = this.hasAttribute(n); const want = force === undefined ? !has : !!force;
      if (want && !has) this.setAttribute(n, ''); else if (!want && has) this.removeAttribute(n);
      return want;
    }
    getAttributeNames() { return [...this._attrs.keys()]; }
    get attributes() { return [...this._attrs].map(([name, value]) => ({ name, value, localName: name })); }
    get children() { return this.childNodes.filter(n => n.nodeType === 1); }
    get childElementCount() { return this.children.length; }
    get firstElementChild() { return this.children[0] || null; }
    get lastElementChild() { const c = this.children; return c[c.length - 1] || null; }
    get nextElementSibling() { for (let n = this.nextSibling; n; n = n.nextSibling) if (n.nodeType === 1) return n; return null; }
    get previousElementSibling() { for (let n = this.previousSibling; n; n = n.previousSibling) if (n.nodeType === 1) return n; return null; }
    get innerHTML() { return this.childNodes.map(serialize).join(''); }
    set innerHTML(h) { for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; parseInto(this, String(h)); this._mut(); }
    get outerHTML() { return serialize(this); }
    set outerHTML(h) { const f = document.createDocumentFragment(); parseInto(f, String(h)); this.replaceWith(f); }
    get innerText() { return this.textContent; }
    set innerText(v) { this.textContent = v; }
    insertAdjacentHTML(pos, h) {
      const f = document.createDocumentFragment(); parseInto(f, String(h));
      this._insertAdj(pos, f);
    }
    insertAdjacentElement(pos, el) { this._insertAdj(pos, el); return el; }
    insertAdjacentText(pos, t) { this._insertAdj(pos, document.createTextNode(t)); }
    _insertAdj(pos, n) {
      switch (String(pos).toLowerCase()) {
        case 'beforebegin': this.parentNode && this.parentNode.insertBefore(n, this); break;
        case 'afterbegin': this.insertBefore(n, this.firstChild); break;
        case 'beforeend': this.appendChild(n); break;
        case 'afterend': this.parentNode && this.parentNode.insertBefore(n, this.nextSibling); break;
        default: throw new DOMException('SyntaxError', 'SyntaxError');
      }
    }
    querySelector(s) { return qsa(this, s, true)[0] || null; }
    querySelectorAll(s) { return makeNodeList(qsa(this, s, false)); }
    getElementsByClassName(c) { const cs = String(c).split(/\s+/).filter(Boolean); return makeNodeList(descendants(this).filter(e => cs.every(x => e.classList.contains(x)))); }
    getElementsByTagName(t) { t = String(t).toLowerCase(); return makeNodeList(descendants(this).filter(e => t === '*' || e.localName.toLowerCase() === t)); }
    matches(s) { return matchesSel(this, parseSelector(s)); }
    webkitMatchesSelector(s) { return this.matches(s); }
    closest(s) { const sel = parseSelector(s); for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (matchesSel(n, sel)) return n; return null; }
    getBoundingClientRect() { return rectOf(this); }
    getClientRects() { return [rectOf(this)]; }
    get offsetWidth() { return rectOf(this).width; }
    get offsetHeight() { return rectOf(this).height; }
    get clientWidth() { return rectOf(this).width; }
    get clientHeight() { return rectOf(this).height; }
    get scrollWidth() { return rectOf(this).width; }
    get scrollHeight() { return rectOf(this).height; }
    get offsetLeft() { return 0; }
    get offsetTop() { return 0; }
    get offsetParent() { return this.parentElement; }
    scrollIntoView() {} scrollTo() {} scrollBy() {} focus() {} blur() {} select() {}
    click() { this.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }
    setPointerCapture(id) { this._cap = id; }
    releasePointerCapture() { this._cap = undefined; }
    hasPointerCapture(id) { return this._cap === id; }
    attachShadow() { throw new DOMException('NotSupportedError', 'NotSupportedError'); }
    animate(kf, opt) { return new Animation(this, kf, opt); }
    getAnimations() { return []; }
    getContext(kind) {
      if (this.localName !== 'canvas') return undefined;
      if (kind !== '2d') return null;
      return this._ctx || (this._ctx = makeCtx2d(this));
    }
    toDataURL() { return 'data:,'; }
    toBlob(cb) { setTimeout(() => cb(null), 0); }
    getBBox() { return { x: 0, y: 0, width: 100, height: 20 }; }
    getTotalLength() { return 100; }
    getPointAtLength(l) { return { x: l, y: 0 }; }
    getComputedTextLength() { return 50; }
    getScreenCTM() { return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, inverse() { return this; } }; }
    createSVGPoint() { return { x: 0, y: 0, matrixTransform() { return this; } }; }
    showModal() { this.setAttribute('open', ''); } show() { this.setAttribute('open', ''); } close() { this.removeAttribute('open'); }
  }
  defineOnProps(Element.prototype);
  defineOnProps(EventTarget.prototype);
  class DocumentFragment extends Node {
    constructor(doc) { super(11, doc || G.document); }
    get nodeName() { return '#document-fragment'; }
    get children() { return this.childNodes.filter(n => n.nodeType === 1); }
    get firstElementChild() { return this.children[0] || null; }
    querySelector(s) { return qsa(this, s, true)[0] || null; }
    querySelectorAll(s) { return makeNodeList(qsa(this, s, false)); }
    getElementById(id) { return descendants(this).find(e => e.id === id) || null; }
  }
  function makeElement(name, ns) { return new Element(name, ns); }
  function makeNodeList(arr) {
    arr.item = i => arr[i] || null;
    return arr;
  }
  function descendants(root) {
    const out = [];
    const walk = n => { for (const c of n.childNodes) if (c.nodeType === 1) { out.push(c); walk(c); } };
    walk(root);
    return out;
  }
  function serialize(n) {
    if (n.nodeType === 3) {
      const p = n.parentNode;
      if (p && p.nodeType === 1 && RAW.has(p.localName)) return n.data;
      return n.data.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u00a0/g, '&nbsp;');
    }
    if (n.nodeType === 8) return '<!--' + n.data + '-->';
    if (n.nodeType === 11) return n.childNodes.map(serialize).join('');
    let s = '<' + n.localName;
    const attrs = new Map(n._attrs);
    if (n._style && n._style.length) attrs.set('style', n._style.cssText); else if (n._style) attrs.delete('style');
    for (const [k, v] of attrs) s += ' ' + k + '="' + String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"';
    if (VOID.has(n.localName) && n.namespaceURI === HTML_NS) return s + '>';
    return s + '>' + n.childNodes.map(serialize).join('') + '</' + n.localName + '>';
  }

  // ---- HTML parser (tolerant subset) --------------------------------------------------------------------------------
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', times: '\u00d7', middot: '\u00b7',
    hellip: '\u2026', mdash: '\u2014', ndash: '\u2013', rarr: '\u2192', larr: '\u2190', uarr: '\u2191', darr: '\u2193',
    copy: '\u00a9', reg: '\u00ae', deg: '\u00b0', bull: '\u2022', plusmn: '\u00b1', laquo: '\u00ab', raquo: '\u00bb',
    hearts: '\u2665', star: '\u2606', check: '\u2713', minus: '\u2212', thinsp: '\u2009', ensp: '\u2002', emsp: '\u2003',
    lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d', euro: '\u20ac', pound: '\u00a3', trade: '\u2122',
    divide: '\u00f7', le: '\u2264', ge: '\u2265', ne: '\u2260', infin: '\u221e', para: '\u00b6', sect: '\u00a7',
    zwj: '\u200d', zwnj: '\u200c', harr: '\u2194', crarr: '\u21b5', lrm: '\u200e', rlm: '\u200f', shy: '\u00ad' };
  function decode(s) {
    if (s.indexOf('&') < 0) return s;
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi, (m, e) => {
      if (e[0] === '#') {
        const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '\ufffd';
      }
      return Object.prototype.hasOwnProperty.call(ENT, e) ? ENT[e] : m;
    });
  }
  const AUTO_CLOSE = { p: ['p', 'div', 'ul', 'ol', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'header', 'footer', 'pre', 'blockquote'],
    li: ['li'], tr: ['tr'], td: ['td', 'th', 'tr'], th: ['td', 'th', 'tr'], option: ['option'], dt: ['dt', 'dd'], dd: ['dt', 'dd'] };
  function parseInto(root, html, isDocument) {
    const stack = [root];
    const top = () => stack[stack.length - 1];
    const nsOf = () => { const t = top(); return t.nodeType === 1 && t.namespaceURI === SVG_NS && t.localName !== 'foreignObject' ? SVG_NS : HTML_NS; };
    let i = 0; const n = html.length;
    const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/y;
    const attrRe = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    const addText = t => {
      if (!t) return;
      const p = top();
      if (isDocument && (p === root || (p.localName === 'html') || (p.localName === 'head')) && !/\S/.test(t)) return;
      const last = p.lastChild;
      if (last && last.nodeType === 3) last.data += decode(t); else p.appendChild(new Text(decode(t)));
    };
    while (i < n) {
      const lt = html.indexOf('<', i);
      if (lt < 0) { addText(html.slice(i)); break; }
      addText(html.slice(i, lt)); i = lt;
      if (html.startsWith('<!--', i)) {
        const e = html.indexOf('-->', i + 4); const end = e < 0 ? n : e;
        top().appendChild(new Comment(html.slice(i + 4, end))); i = e < 0 ? n : e + 3; continue;
      }
      if (html.startsWith('<!', i) || html.startsWith('<?', i)) { const e = html.indexOf('>', i); i = e < 0 ? n : e + 1; continue; }
      tagRe.lastIndex = i;
      const m = tagRe.exec(html);
      if (!m) { addText('<'); i++; continue; }
      i = tagRe.lastIndex;
      const closing = m[1] === '/'; const ns = nsOf();
      let name = m[2]; const lname = name.toLowerCase();
      if (closing) {
        for (let k = stack.length - 1; k > 0; k--) {
          if (stack[k].localName.toLowerCase() === lname) { stack.length = k; break; }
        }
        continue;
      }
      if (isDocument && (lname === 'html' || lname === 'head' || lname === 'body')) {
        const el = lname === 'html' ? root.documentElement : lname === 'head' ? root.head : root.body;
        attrRe.lastIndex = 0; let a;
        while ((a = attrRe.exec(m[3]))) el.setAttribute(a[1], decode(a[2] ?? a[3] ?? a[4] ?? ''));
        stack.length = 1;
        if (lname === 'head') stack.push(root.head);
        else if (lname === 'body') stack.push(root.body);
        continue;
      }
      const elNs = lname === 'svg' ? SVG_NS : ns;
      const el = makeElement(elNs === HTML_NS ? lname : name, elNs);
      attrRe.lastIndex = 0; let a;
      while ((a = attrRe.exec(m[3]))) el._attrs.set(elNs === HTML_NS ? a[1].toLowerCase() : a[1], decode(a[2] ?? a[3] ?? a[4] ?? ''));
      if (el._attrs.has('style')) el.style.cssText = el._attrs.get('style');
      for (const k of el._attrs.keys()) if (k.startsWith('on')) inlinePending.push([el, k, el._attrs.get(k)]);
      const ac = AUTO_CLOSE[lname];
      if (elNs === HTML_NS) {
        for (const [k, closers] of Object.entries(AUTO_CLOSE)) {
          if (closers.includes(lname)) {
            for (let s = stack.length - 1; s > 0; s--) {
              const t = stack[s].localName;
              if (t === k) { stack.length = s; break; }
              if (['div', 'table', 'ul', 'ol', 'tbody', 'section', 'body'].includes(t)) break;
            }
          }
        }
      }
      void ac;
      if (isDocument && stack.length === 1) {
        const inHead = ['meta', 'title', 'style', 'link', 'base', 'script'].includes(lname) && root.body.childNodes.length === 0;
        stack.push(inHead ? root.head : root.body);
      }
      top().appendChild(el);
      if (RAW.has(lname) && elNs === HTML_NS) {
        const close = html.toLowerCase().indexOf('</' + lname, i);
        const end = close < 0 ? n : close;
        const txt = html.slice(i, end);
        if (txt) el.appendChild(new Text(lname === 'textarea' || lname === 'title' ? decode(txt) : txt));
        i = close < 0 ? n : html.indexOf('>', close) + 1 || n;
        continue;
      }
      if (m[4] === '/' && elNs === SVG_NS) continue;
      if (!(VOID.has(lname) && elNs === HTML_NS)) stack.push(el);
    }
  }

  // ---- selectors ----------------------------------------------------------------------------------------------------
  const selCache = new Map();
  function parseSelector(s) {
    s = String(s);
    let r = selCache.get(s);
    if (r) return r;
    r = splitTop(s, ',').map(x => parseComplex(x.trim()));
    if (r.some(x => !x)) throw new DOMException("'" + s + "' is not a valid selector", 'SyntaxError');
    if (selCache.size < 500) selCache.set(s, r);
    return r;
  }
  function splitTop(s, ch) {
    const out = []; let depth = 0, q = null, cur = '';
    for (const c of s) {
      if (q) { if (c === q) q = null; cur += c; continue; }
      if (c === '"' || c === "'") q = c;
      if (c === '(' || c === '[') depth++;
      if (c === ')' || c === ']') depth--;
      if (c === ch && depth === 0) { out.push(cur); cur = ''; continue; }
      cur += c;
    }
    out.push(cur);
    return out;
  }
  function parseComplex(s) {
    if (!s) return null;
    const parts = []; // [{comb, compound}]
    let i = 0, comb = null;
    const re = /\s*([>+~])\s*|\s+/y;
    while (i < s.length) {
      const c = parseCompound(s, i);
      if (!c) return null;
      parts.push({ comb, sel: c.sel }); i = c.end;
      if (i >= s.length) break;
      re.lastIndex = i; const m = re.exec(s);
      if (!m) return null;
      comb = m[1] || ' '; i = re.lastIndex;
    }
    return parts;
  }
  function parseCompound(s, i) {
    const sel = { tag: null, id: null, cls: [], attrs: [], pseudo: [] };
    const start = i;
    let m;
    const ident = /-?[_a-zA-Z\u00a0-\uffff\\][-_a-zA-Z0-9\u00a0-\uffff\\]*/y;
    if (s[i] === '*') i++;
    else { ident.lastIndex = i; if ((m = ident.exec(s))) { sel.tag = m[0].toLowerCase(); i = ident.lastIndex; } }
    for (;;) {
      const c = s[i];
      if (c === '#') { ident.lastIndex = i + 1; m = ident.exec(s); if (!m) return null; sel.id = m[0].replace(/\\/g, ''); i = ident.lastIndex; }
      else if (c === '.') { ident.lastIndex = i + 1; m = ident.exec(s); if (!m) return null; sel.cls.push(m[0].replace(/\\/g, '')); i = ident.lastIndex; }
      else if (c === '[') {
        const e = s.indexOf(']', i); if (e < 0) return null;
        const am = /^\s*([^\s~|^$*!=]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]*))\s*(i)?)?\s*$/.exec(s.slice(i + 1, e));
        if (!am) return null;
        sel.attrs.push({ name: am[1].toLowerCase(), op: am[2] || null, val: am[3] ?? am[4] ?? am[5] ?? '' }); i = e + 1;
      } else if (c === ':') {
        let j = i + 1; if (s[j] === ':') j++;
        ident.lastIndex = j; m = ident.exec(s); if (!m) return null;
        const name = m[0].toLowerCase(); i = ident.lastIndex; let arg = null;
        if (s[i] === '(') {
          let d = 1, k = i + 1;
          while (k < s.length && d) { if (s[k] === '(') d++; else if (s[k] === ')') d--; k++; }
          arg = s.slice(i + 1, k - 1); i = k;
        }
        sel.pseudo.push({ name, arg: name === 'not' || name === 'is' || name === 'where' ? parseSelector(arg) : arg });
      } else break;
    }
    if (i === start) return null;
    return { sel, end: i };
  }
  function nth(arg, idx) {
    arg = String(arg).trim().toLowerCase();
    if (arg === 'odd') return idx % 2 === 1;
    if (arg === 'even') return idx % 2 === 0;
    const m = /^([+-]?\d*)n\s*(?:([+-])\s*(\d+))?$/.exec(arg);
    if (!m) return idx === +arg;
    const a = m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : +m[1];
    const b = m[2] ? (m[2] === '-' ? -m[3] : +m[3]) : 0;
    if (a === 0) return idx === b;
    return (idx - b) / a >= 0 && (idx - b) % a === 0;
  }
  function matchCompound(el, c) {
    if (el.nodeType !== 1) return false;
    if (c.tag && el.localName.toLowerCase() !== c.tag) return false;
    if (c.id && el.id !== c.id) return false;
    for (const k of c.cls) if (!el.classList.contains(k)) return false;
    for (const a of c.attrs) {
      const v = el.getAttribute(a.name);
      if (v === null) return false;
      switch (a.op) {
        case null: break;
        case '=': if (v !== a.val) return false; break;
        case '~=': if (!v.split(/\s+/).includes(a.val)) return false; break;
        case '^=': if (!a.val || !v.startsWith(a.val)) return false; break;
        case '$=': if (!a.val || !v.endsWith(a.val)) return false; break;
        case '*=': if (!a.val || !v.includes(a.val)) return false; break;
        case '|=': if (v !== a.val && !v.startsWith(a.val + '-')) return false; break;
      }
    }
    for (const p of c.pseudo) {
      const sib = el.parentNode ? el.parentNode.childNodes.filter(n => n.nodeType === 1) : [el];
      const idx = sib.indexOf(el);
      const typed = sib.filter(n => n.localName === el.localName);
      switch (p.name) {
        case 'not': if (matchesSel(el, p.arg)) return false; break;
        case 'is': case 'where': if (!matchesSel(el, p.arg)) return false; break;
        case 'first-child': if (idx !== 0) return false; break;
        case 'last-child': if (idx !== sib.length - 1) return false; break;
        case 'only-child': if (sib.length !== 1) return false; break;
        case 'nth-child': if (!nth(p.arg, idx + 1)) return false; break;
        case 'nth-last-child': if (!nth(p.arg, sib.length - idx)) return false; break;
        case 'first-of-type': if (typed[0] !== el) return false; break;
        case 'last-of-type': if (typed[typed.length - 1] !== el) return false; break;
        case 'nth-of-type': if (!nth(p.arg, typed.indexOf(el) + 1)) return false; break;
        case 'empty': if (el.childNodes.length) return false; break;
        case 'checked': if (!el.checked) return false; break;
        case 'disabled': if (!el.hasAttribute('disabled')) return false; break;
        case 'enabled': if (el.hasAttribute('disabled')) return false; break;
        case 'root': if (el !== document.documentElement) return false; break;
        case 'scope': break;
        default: return false; // :hover, :focus, ::before, …
      }
    }
    return true;
  }
  function matchesSel(el, list) { return list.some(parts => matchParts(el, parts, parts.length - 1)); }
  function matchParts(el, parts, k) {
    if (!matchCompound(el, parts[k].sel)) return false;
    if (k === 0) return true;
    const comb = parts[k].comb;
    if (comb === '>') return !!el.parentElement && matchParts(el.parentElement, parts, k - 1);
    if (comb === ' ') { for (let p = el.parentElement; p; p = p.parentElement) if (matchParts(p, parts, k - 1)) return true; return false; }
    if (comb === '+') { const p = el.previousElementSibling; return !!p && matchParts(p, parts, k - 1); }
    if (comb === '~') { for (let p = el.previousElementSibling; p; p = p.previousElementSibling) if (matchParts(p, parts, k - 1)) return true; return false; }
    return false;
  }
  function qsa(root, s, first) {
    const sel = parseSelector(s);
    const out = [];
    const walk = n => {
      for (const c of n.childNodes) {
        if (c.nodeType !== 1) continue;
        if (matchesSel(c, sel)) { out.push(c); if (first) return true; }
        if (walk(c)) return true;
      }
      return false;
    };
    walk(root);
    return out;
  }

  // ---- canvas 2d ----------------------------------------------------------------------------------------------------
  function makeCtx2d(canvas) {
    const noop = function () { stats.canvasCmds++; };
    const ctx = {
      canvas, fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', miterLimit: 10,
      lineDashOffset: 0, font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', direction: 'inherit',
      globalAlpha: 1, globalCompositeOperation: 'source-over', imageSmoothingEnabled: true, imageSmoothingQuality: 'low',
      shadowBlur: 0, shadowColor: 'rgba(0, 0, 0, 0)', shadowOffsetX: 0, shadowOffsetY: 0, filter: 'none',
      _dash: [],
      setLineDash(d) { stats.canvasCmds++; this._dash = Array.from(d); },
      getLineDash() { return this._dash.slice(); },
      measureText(t) {
        const m = /(\d+(?:\.\d+)?)px/.exec(this.font); const size = m ? +m[1] : 10;
        const w = String(t).length * size * 0.55;
        return { width: w, actualBoundingBoxLeft: 0, actualBoundingBoxRight: w, actualBoundingBoxAscent: size * 0.8, actualBoundingBoxDescent: size * 0.2, fontBoundingBoxAscent: size * 0.9, fontBoundingBoxDescent: size * 0.25 };
      },
      createLinearGradient() { return { addColorStop() {} }; },
      createRadialGradient() { return { addColorStop() {} }; },
      createConicGradient() { return { addColorStop() {} }; },
      createPattern() { return {}; },
      getImageData(x, y, w, h) { const n = Math.max(0, Math.min(w * h * 4, 1 << 20)); return { width: w, height: h, data: new Uint8ClampedArray(n) }; },
      createImageData(w, h) { return this.getImageData(0, 0, w, h); },
      isPointInPath() { return false; }, isPointInStroke() { return false; },
      getTransform() { return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }; },
    };
    for (const k of ['save', 'restore', 'scale', 'rotate', 'translate', 'transform', 'setTransform', 'resetTransform', 'clearRect',
      'fillRect', 'strokeRect', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'bezierCurveTo', 'quadraticCurveTo', 'arc',
      'arcTo', 'ellipse', 'rect', 'roundRect', 'fill', 'stroke', 'clip', 'fillText', 'strokeText', 'drawImage', 'reset',
      'putImageData', 'drawFocusIfNeeded']) ctx[k] = noop;
    return ctx;
  }
  class Path2D { constructor() {} addPath() {} closePath() {} moveTo() {} lineTo() {} bezierCurveTo() {} quadraticCurveTo() {} arc() {} arcTo() {} ellipse() {} rect() {} roundRect() {} }

  // ---- timers -------------------------------------------------------------------------------------------------------
  let timerSeq = 0;
  const timers = new Map(); // id -> {due, fn, args, interval}
  let rafSeq = 0;
  let rafs = new Map();
  function addTimer(fn, delay, args, interval) {
    if (timers.size >= 64) throw new RangeError('Too many timers (64 live)');
    delay = Math.max(1, +delay || 0);
    const id = ++timerSeq;
    timers.set(id, { due: clock.now + delay, fn, args, interval: interval ? delay : 0, seq: id });
    return id;
  }
  const clearT = id => { timers.delete(id); };
  def(G, {
    setTimeout: (fn, d, ...a) => addTimer(fn, d, a, false),
    setInterval: (fn, d, ...a) => addTimer(fn, d, a, true),
    clearTimeout: clearT, clearInterval: clearT,
    requestAnimationFrame: fn => { const id = ++rafSeq; rafs.set(id, fn); return id; },
    cancelAnimationFrame: id => { rafs.delete(id); },
    requestIdleCallback: fn => G.setTimeout(() => fn({ didTimeout: false, timeRemaining: () => 10 }), 1),
    cancelIdleCallback: id => G.clearTimeout(id),
  });
  if (typeof G.queueMicrotask !== 'function') G.queueMicrotask = fn => { Promise.resolve().then(fn); };

  class Animation extends EventTarget {
    constructor(el, kf, opt) {
      super();
      const o = typeof opt === 'number' ? { duration: opt } : (opt || {});
      this.effect = { target: el, getKeyframes: () => Array.isArray(kf) ? kf : [], getTiming: () => o, getComputedTiming: () => ({ progress: 0 }) };
      this.playState = 'running'; this.currentTime = 0; this.playbackRate = 1; this.startTime = clock.now; this.id = '';
      this.onfinish = null; this.oncancel = null;
      let res, rej; this.finished = new Promise((a, b) => { res = a; rej = b; }); this.finished.catch(() => {});
      this.ready = Promise.resolve(this);
      const total = (+o.duration || 0) * (o.iterations === Infinity ? 0 : (+o.iterations || 1)) + (+o.delay || 0);
      if (o.iterations !== Infinity) this._t = G.setTimeout(() => this.finish(), total || 1);
      this._res = res; this._rej = rej;
    }
    play() { this.playState = 'running'; }
    pause() { this.playState = 'paused'; }
    reverse() {} updatePlaybackRate(r) { this.playbackRate = r; } commitStyles() {} persist() {}
    finish() { if (this.playState === 'finished') return; this.playState = 'finished'; G.clearTimeout(this._t); this._res(this); const e = new Event('finish'); this.dispatchEvent(e); if (typeof this.onfinish === 'function') guard('onfinish', this.onfinish, this, [e]); }
    cancel() { if (this.playState === 'idle') return; this.playState = 'idle'; G.clearTimeout(this._t); this._rej(new DOMException('The user aborted a request.', 'AbortError')); if (typeof this.oncancel === 'function') guard('oncancel', this.oncancel, this, [new Event('cancel')]); }
  }

  // ---- storage ------------------------------------------------------------------------------------------------------
  class Storage {
    constructor() { this._m = new Map(); }
    get length() { return this._m.size; }
    key(i) { return [...this._m.keys()][i] ?? null; }
    getItem(k) { k = String(k); return this._m.has(k) ? this._m.get(k) : null; }
    setItem(k, v) {
      k = String(k); v = String(v);
      let size = k.length + v.length;
      for (const [a, b] of this._m) if (a !== k) size += a.length + b.length;
      if (size > 4096) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      this._m.set(k, v);
    }
    removeItem(k) { this._m.delete(String(k)); }
    clear() { this._m.clear(); }
  }

  // ---- DOMException -------------------------------------------------------------------------------------------------
  class DOMException extends Error {
    constructor(message, name) { super(message === undefined ? '' : String(message)); this.name = name || 'Error'; }
  }
  if (typeof G.DOMException !== 'function') G.DOMException = DOMException;

  // ---- document -----------------------------------------------------------------------------------------------------
  class Document extends Node {
    constructor() {
      super(9, null);
      this.documentElement = null; this.head = null; this.body = null;
      this.readyState = 'loading'; this.hidden = false; this.visibilityState = 'visible'; this.title = '';
      this.fonts = { ready: Promise.resolve(), load: () => Promise.resolve([]), check: () => true, addEventListener() {} };
      this.timeline = { get currentTime() { return clock.now; } };
      this.defaultView = G; this.cookie = '';
    }
    get nodeName() { return '#document'; }
    get activeElement() { return this.body; }
    get scrollingElement() { return this.documentElement; }
    get children() { return [this.documentElement]; }
    get scripts() { return makeNodeList(this.documentElement ? this.documentElement.querySelectorAll('script').slice() : []); }
    createElement(n) { return makeElement(String(n), HTML_NS); }
    createElementNS(ns, n) { return makeElement(String(n), ns === SVG_NS ? SVG_NS : HTML_NS); }
    createTextNode(t) { return new Text(t, this); }
    createComment(t) { return new Comment(t, this); }
    createDocumentFragment() { return new DocumentFragment(this); }
    createEvent() { return new Event(''); }
    getElementById(id) { id = String(id); return descendants(this).find(e => e.getAttribute('id') === id) || null; }
    querySelector(s) { return qsa(this, s, true)[0] || null; }
    querySelectorAll(s) { return makeNodeList(qsa(this, s, false)); }
    getElementsByClassName(c) { return Element.prototype.getElementsByClassName.call(this, c); }
    getElementsByTagName(t) { return Element.prototype.getElementsByTagName.call(this, t); }
    elementFromPoint() { return this.body; }
    hasFocus() { return true; }
    execCommand() { return false; }
  }
  const document = new Document();
  const windowTarget = new EventTarget();

  // ---- globals ------------------------------------------------------------------------------------------------------
  def(G, {
    Event, CustomEvent, UIEvent, MouseEvent, PointerEvent, EventTarget, Node, Element, HTMLElement: Element,
    SVGElement: Element, HTMLCanvasElement: Element, HTMLImageElement: Element, HTMLButtonElement: Element,
    HTMLInputElement: Element, HTMLDivElement: Element, Text, Comment, DocumentFragment, Document, Path2D, Animation,
    Storage, document, window: G, self: G, globalThis: G, top: G, parent: G, frames: G,
    localStorage: new Storage(), sessionStorage: new Storage(),
    innerWidth: 360, innerHeight: 600, outerWidth: 360, outerHeight: 600, devicePixelRatio: 2, scrollX: 0, scrollY: 0,
    pageXOffset: 0, pageYOffset: 0, screen: { width: 360, height: 800, availWidth: 360, availHeight: 800, orientation: { type: 'portrait-primary', angle: 0, addEventListener() {} } },
    navigator: { language: 'en-US', languages: ['en-US'], userAgent: 'Mozilla/5.0 (Linux; Android 15) TelegramWidget/1', platform: 'Linux', hardwareConcurrency: 4, maxTouchPoints: 5, onLine: false, cookieEnabled: false },
    location: { href: 'about:blank', hash: '', search: '', pathname: 'blank', origin: 'null', protocol: 'about:', host: '', hostname: '', reload() {}, assign() {}, replace() {} },
    history: { length: 1, state: null, pushState() {}, replaceState() {}, back() {}, forward() {}, go() {} },
    addEventListener: (t, f, o) => windowTarget.addEventListener(t, f, o),
    removeEventListener: (t, f, o) => windowTarget.removeEventListener(t, f, o),
    dispatchEvent: e => windowTarget.dispatchEvent(e),
    alert() {}, confirm() { return false; }, prompt() { return null; }, print() {}, open() { return null; }, close() {}, focus() {}, blur() {},
    scrollTo() {}, scrollBy() {}, scroll() {}, postMessage() {}, stop() {},
    matchMedia: q => ({ matches: /prefers-color-scheme:\s*light/.test(q) || /min-width:\s*(\d+)/.test(q) && +RegExp.$1 <= 360, media: String(q), onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    getComputedStyle: (el) => {
      const st = el && el._style;
      return new Proxy({ getPropertyValue: n => {
        n = String(n).trim();
        if (st && st.getPropertyValue(n)) return st.getPropertyValue(n);
        if (n.startsWith('--tg-')) return THEME_VARS[n] || '';
        return n === 'display' ? 'block' : n === 'opacity' ? '1' : n === 'transform' ? 'none' : '';
      } }, { get(t, p) { if (p === 'getPropertyValue') return t.getPropertyValue; if (typeof p !== 'string') return undefined; return t.getPropertyValue(kebab(p)); } });
    },
    fetch: () => Promise.reject(new DOMException('Network is disabled in widgets', 'NetworkDisabledError')),
    XMLHttpRequest: function () { throw new DOMException('Network is disabled in widgets', 'NetworkDisabledError'); },
    WebSocket: function () { throw new DOMException('Network is disabled in widgets', 'NetworkDisabledError'); },
    Worker: function () { throw new DOMException('Network is disabled in widgets', 'NetworkDisabledError'); },
    Image: function (w, h) { const e = document.createElement('img'); if (w) e.width = w; if (h) e.height = h; return e; },
    MutationObserver: class { constructor(cb) { this.cb = cb; } observe() {} disconnect() {} takeRecords() { return []; } },
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; this.els = []; }
      observe(el) { this.els.push(el); G.setTimeout(() => { if (this.els.includes(el)) { const r = rectOf(el); guard('ResizeObserver', this.cb, this, [[{ target: el, contentRect: r, borderBoxSize: [{ inlineSize: r.width, blockSize: r.height }], contentBoxSize: [{ inlineSize: r.width, blockSize: r.height }] }], this]); } }, 1); }
      unobserve(el) { this.els = this.els.filter(x => x !== el); } disconnect() { this.els = []; }
    },
    IntersectionObserver: class {
      constructor(cb) { this.cb = cb; this.els = []; }
      observe(el) { this.els.push(el); G.setTimeout(() => { if (this.els.includes(el)) guard('IntersectionObserver', this.cb, this, [[{ target: el, isIntersecting: true, intersectionRatio: 1, boundingClientRect: rectOf(el), intersectionRect: rectOf(el), rootBounds: null, time: clock.now }], this]); }, 1); }
      unobserve(el) { this.els = this.els.filter(x => x !== el); } disconnect() { this.els = []; } takeRecords() { return []; }
    },
    CSS: { supports: () => true, escape: s => String(s).replace(/[^a-zA-Z0-9_-]/g, c => '\\' + c) },
    console: (() => {
      const out = (lvl) => (...a) => { if (logs.length < 200) logs.push(lvl + ' ' + a.map(x => typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch (e) { return String(x); } })()).join(' ').slice(0, 300)); };
      return { log: out('log'), info: out('info'), warn: out('warn'), error: out('error'), debug: out('debug'), trace: out('trace'), dir: out('dir'), table: out('table'), group() {}, groupEnd() {}, groupCollapsed() {}, time() {}, timeEnd() {}, timeLog() {}, count() {}, countReset() {}, assert(c, ...a) { if (!c) out('assert')(...a); }, clear() {} };
    })(),
  });
  // deterministic crypto (keeps native subtle-less objects out of the differential)
  def(G, { crypto: {
    getRandomValues(a) {
      if (!ArrayBuffer.isView(a)) throw new TypeError('not a typed array');
      if (a.byteLength > 65536) throw new DOMException('quota', 'QuotaExceededError');
      const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
      for (let i = 0; i < b.length; i++) b[i] = Math.floor(rnd() * 256);
      return a;
    },
    randomUUID() { const h = () => Math.floor(rnd() * 16).toString(16); let s = ''; for (let i = 0; i < 32; i++) s += h(); return s.slice(0, 8) + '-' + s.slice(8, 12) + '-4' + s.slice(13, 16) + '-a' + s.slice(17, 20) + '-' + s.slice(20, 32); },
  } });
  if (typeof G.structuredClone !== 'function') G.structuredClone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  if (typeof G.atob !== 'function') {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    G.btoa = s => { s = String(s); let o = ''; for (let i = 0; i < s.length; i += 3) { const a = s.charCodeAt(i), b = s.charCodeAt(i + 1), c = s.charCodeAt(i + 2); if (a > 255 || b > 255 || c > 255) throw new DOMException('Invalid character', 'InvalidCharacterError'); const n = (a << 16) | ((b || 0) << 8) | (c || 0); o += A[n >> 18 & 63] + A[n >> 12 & 63] + (isNaN(b) ? '=' : A[n >> 6 & 63]) + (isNaN(c) ? '=' : A[n & 63]); } return o; };
    G.atob = s => { s = String(s).replace(/[\s=]/g, ''); let o = '', buf = 0, bits = 0; for (const ch of s) { const v = A.indexOf(ch); if (v < 0) throw new DOMException('Invalid character', 'InvalidCharacterError'); buf = (buf << 6) | v; bits += 6; if (bits >= 8) { bits -= 8; o += String.fromCharCode((buf >> bits) & 255); } } return o; };
  }

  // ---- TelegramWidget -----------------------------------------------------------------------------------------------
  const THEME = Object.freeze({ bg_color: '#ffffff', text_color: '#000000', hint_color: '#999999', link_color: '#2481cc',
    button_color: '#2481cc', button_text_color: '#ffffff', secondary_bg_color: '#efeff3', accent_text_color: '#2481cc',
    subtitle_text_color: '#999999', destructive_text_color: '#e53935', section_bg_color: '#ffffff',
    section_header_text_color: '#6d6d72', section_separator_color: '#c8c7cc', header_bg_color: '#ffffff', bottom_bar_bg_color: '#ffffff' });
  const THEME_VARS = {};
  for (const [k, v] of Object.entries(THEME)) THEME_VARS['--tg-theme-' + k.replace(/_/g, '-')] = v;
  const tgHandlers = Object.create(null);
  let reqInFlight = false;
  const haptic = {};
  for (const k of ['impactOccurred', 'notificationOccurred', 'selectionChanged']) haptic[k] = function (s) { stats.tgCalls.push(k + ':' + (s || '')); return haptic; };
  const tg = {
    profile: 1,
    isProfileAtLeast: n => 1 >= n,
    colorScheme: 'light', themeParams: THEME, theme: THEME,
    isActive: true, isPreview: false, isForward: false, chatType: 'private',
    viewer: Object.freeze({ id: 1, first_name: 'Test', username: 'tester', is_premium: false }),
    chatData: null, publicData: null,
    contentSafeAreaInset: Object.freeze({ top: 0, right: 0, bottom: 0, left: 0, cornerLeft: 0, cornerRight: 0 }),
    wallet: null,
    HapticFeedback: haptic,
    watchPublicData() { stats.tgCalls.push('watchPublicData'); }, unwatchPublicData() { stats.tgCalls.push('unwatchPublicData'); },
    request(data, opts) {
      stats.tgCalls.push('request');
      const len = typeof data === 'string' ? new TextEncoder().encode(data).length : -1;
      if (len < 1 || len > 64) return Promise.reject(Object.assign(new Error('bad data'), { name: 'WidgetRequestError', code: 'FAILED' }));
      if (reqInFlight) return Promise.reject(Object.assign(new Error('busy'), { name: 'WidgetRequestError', code: 'BUSY' }));
      reqInFlight = true;
      return new Promise(res => G.setTimeout(() => { reqInFlight = false; res(Object.freeze({ result: null })); }, 120));
    },
    copyText(t) { stats.tgCalls.push('copyText'); }, openLink(u) { stats.tgCalls.push('openLink'); }, openTelegramLink(u) { stats.tgCalls.push('openTelegramLink'); },
    setResizeAnchor(a) { stats.tgCalls.push('setResizeAnchor:' + a); },
    ready() { stats.tgCalls.push('ready'); },
    onEvent(type, fn) { const a = tgHandlers[type] || (tgHandlers[type] = []); if (a.length < 16 && typeof fn === 'function') a.push(fn); },
    offEvent(type, fn) { const a = tgHandlers[type]; if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
    onTheme(fn) { tg.onEvent('themeChanged', fn); },
  };
  def(G, { TelegramWidget: tg });

  // ---- host driver hooks ----------------------------------------------------------------------------------------------
  const inlinePending = [];
  const inlineBound = [];
  function fireTimersUntil(target) {
    let guardN = 0;
    for (;;) {
      let best = null;
      for (const [id, t] of timers) if (t.due <= target && (!best || t.due < best[1].due || (t.due === best[1].due && t.seq < best[1].seq))) best = [id, t];
      if (!best || ++guardN > 2000) break;
      const [id, t] = best;
      clock.now = Math.max(clock.now, t.due);
      if (t.interval) { t.due += t.interval; t.seq = ++timerSeq; } else timers.delete(id);
      stats.timersFired++;
      if (typeof t.fn === 'function') guard('timer', t.fn, G, t.args);
    }
  }
  def(G, {
    __boot(html) {
      const htmlEl = makeElement('html', HTML_NS), head = makeElement('head', HTML_NS), body = makeElement('body', HTML_NS);
      document.childNodes = []; document.appendChild(htmlEl); htmlEl.appendChild(head); htmlEl.appendChild(body);
      document.documentElement = htmlEl; document.head = head; document.body = body;
      for (const [k, v] of Object.entries(THEME_VARS)) htmlEl.style.setProperty(k, v);
      parseInto(document, String(html), true);
      return nodeCount;
    },
    __scripts() {
      return JSON.stringify(document.scripts.filter(s => !s.hasAttribute('src') && (!s.getAttribute('type') || /javascript|module/.test(s.getAttribute('type')))).map(s => s.textContent));
    },
    __inlineHandlers() {
      const out = [];
      for (const [el, attr, code] of inlinePending.splice(0)) { inlineBound.push([el, attr]); out.push(code); }
      return JSON.stringify(out);
    },
    __bindInline(i, fn) { const [el, attr] = inlineBound[i]; el[attr] = fn; },
    __fireLoad() {
      document.readyState = 'interactive';
      document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
      document.readyState = 'complete';
      windowTarget.dispatchEvent(new Event('load'));
      if (typeof G.onload === 'function') guard('onload', G.onload, G, [new Event('load')]);
    },
    __tick(dt) {
      const target = clock.now + dt;
      fireTimersUntil(target);
      clock.now = target;
      if (rafs.size) {
        const cur = rafs; rafs = new Map();
        for (const fn of cur.values()) { stats.rafFired++; guard('raf', fn, G, [clock.now]); }
      }
      return timers.size + rafs.size;
    },
    __interact() {
      // tap every element that listens for a tap, as a user would, in document order (capped)
      const kinds = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
      const els = descendants(document).filter(e => (e._l && kinds.some(k => e._l[k] && e._l[k].length)) || e._onclick || e._onpointerdown).slice(0, 25);
      const docListens = document._l && kinds.some(k => document._l[k] && document._l[k].length);
      if (!els.length && docListens) els.push(document.body);
      for (const el of els) {
        const init = { bubbles: true, cancelable: true, clientX: 10, clientY: 10, pointerId: 1, isPrimary: true };
        el.dispatchEvent(new PointerEvent('pointerdown', init));
        el.dispatchEvent(new MouseEvent('mousedown', init));
        el.dispatchEvent(new PointerEvent('pointermove', Object.assign({}, init, { clientX: 14 })));
        el.dispatchEvent(new PointerEvent('pointerup', init));
        el.dispatchEvent(new MouseEvent('mouseup', init));
        el.dispatchEvent(new MouseEvent('click', init));
      }
      return els.length;
    },
    __fireTg(type, data) {
      if (type === 'chatDataChanged') tg.chatData = data;
      if (type === 'publicDataChanged') tg.publicData = data;
      for (const fn of (tgHandlers[type] || []).slice()) guard('tg ' + type, fn, tg, [{ type, data }]);
    },
    __snapshot() {
      return JSON.stringify({ html: document.documentElement ? serialize(document.documentElement) : '', errors, logs, nodes: descendants(document).length,
        canvasCmds: stats.canvasCmds, timersFired: stats.timersFired, rafFired: stats.rafFired, tgCalls: stats.tgCalls.slice(0, 50),
        storage: G.localStorage._m.size, defineFailures, live: { timers: timers.size, rafs: rafs.size } });
    },
    __messages() { return JSON.stringify(messages); },
  });
})(globalThis);
