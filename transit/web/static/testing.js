// Only in the test version (npm run build:test), before everything else. The test version lives on the same web address
// as the live site, and a browser gives both one storage. Here every saved name gets a prefix, so the test version can
// neither read nor change what the live site saved.
(function () {
  var mark = 'charliemaps-test:', S = Storage.prototype;
  var get = S.getItem, set = S.setItem, remove = S.removeItem, key = S.key, size = Object.getOwnPropertyDescriptor(S, 'length').get;
  function own(store) {
    var out = [];
    for (var i = 0; i < size.call(store); i++) { var k = key.call(store, i); if (k.indexOf(mark) === 0) out.push(k); }
    return out;
  }
  S.getItem = function (k) { return get.call(this, mark + k); };
  S.setItem = function (k, v) { set.call(this, mark + k, v); };
  S.removeItem = function (k) { remove.call(this, mark + k); };
  S.key = function (i) { var k = own(this)[i]; return k === undefined ? null : k.slice(mark.length); };
  S.clear = function () { var store = this; own(store).forEach(function (k) { remove.call(store, k); }); };
  Object.defineProperty(S, 'length', { configurable: true, get: function () { return own(this).length; } });
})();
