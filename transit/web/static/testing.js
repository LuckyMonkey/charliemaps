// Only in the test version (npm run build:test), before everything else: in the page, and at the top of its workers. The
// test version lives on the same web address as the live site, and a browser gives both one storage and one set of kept
// files. Here every saved name gets a prefix, so the test version can neither read nor change what the live site saved.
(function () {
  var mark = 'charliemaps-test:', mine = function (k) { return k.indexOf(mark) === 0; }, plain = function (k) { return k.slice(mark.length); };
  if (typeof Storage !== 'undefined') {
    var S = Storage.prototype, get = S.getItem, set = S.setItem, remove = S.removeItem, key = S.key, size = Object.getOwnPropertyDescriptor(S, 'length').get;
    var own = function (store) {
      var out = [];
      for (var i = 0; i < size.call(store); i++) { var k = key.call(store, i); if (mine(k)) out.push(k); }
      return out;
    };
    S.getItem = function (k) { return get.call(this, mark + k); };
    S.setItem = function (k, v) { set.call(this, mark + k, v); };
    S.removeItem = function (k) { remove.call(this, mark + k); };
    S.key = function (i) { var k = own(this)[i]; return k === undefined ? null : plain(k); };
    S.clear = function () { var store = this; own(store).forEach(function (k) { remove.call(store, k); }); };
    Object.defineProperty(S, 'length', { configurable: true, get: function () { return own(this).length; } });
  }
  if (typeof CacheStorage !== 'undefined') {
    var C = CacheStorage.prototype, open = C.open, has = C.has, drop = C.delete, keys = C.keys;
    C.open = function (k) { return open.call(this, mark + k); };
    C.has = function (k) { return has.call(this, mark + k); };
    C.delete = function (k) { return drop.call(this, mark + k); };
    C.keys = function () { return keys.call(this).then(function (all) { return all.filter(mine).map(plain); }); };
    C.match = function (request, options) {
      var self = this;
      return self.keys().then(function (all) {
        return all.reduce(function (found, k) { return found.then(function (hit) { return hit || self.open(k).then(function (c) { return c.match(request, options); }); }); }, Promise.resolve(undefined));
      });
    };
  }
})();
