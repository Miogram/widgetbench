// expect: budget
try { [].map(1n << 100000000n) } catch (e) {}
