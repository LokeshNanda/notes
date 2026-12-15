// A small QR code generator, used by the index to show the sync setup link as a code
// a phone can scan. tools/build.py copies this file into the site; the index loads it
// only when "Show QR code" is pressed.
//
//   NotesQR("some text")  ->  rows of true (dark) / false (light), without the quiet border
//
// It writes the text as bytes (UTF-8) at error correction level L, the densest level,
// and picks the smallest symbol that fits. It throws when the text is too long for any.
(function () {
  "use strict";

  // Error correction level L, by version (1 to 40): check bytes per block, and number of blocks.
  var ECC = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30];
  var BLOCKS = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25];

  // Modules left for data and check bytes once the fixed patterns are drawn.
  function rawModules(ver) {
    var n = (16 * ver + 128) * ver + 64, a;
    if (ver >= 2) {
      a = Math.floor(ver / 7) + 2;
      n -= (25 * a - 10) * a - 55;
      if (ver >= 7) n -= 36;
    }
    return n;
  }
  function dataBytes(ver) { return Math.floor(rawModules(ver) / 8) - ECC[ver] * BLOCKS[ver]; }

  // Reed-Solomon check bytes, over GF(256) with the polynomial 0x11D.
  function mul(x, y) {
    var z = 0, i;
    for (i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; }
    return z;
  }
  function divisor(degree) {
    var out = [], root = 1, i, j;
    for (i = 0; i < degree - 1; i++) out.push(0);
    out.push(1);
    for (i = 0; i < degree; i++) {
      for (j = 0; j < out.length; j++) {
        out[j] = mul(out[j], root);
        if (j + 1 < out.length) out[j] ^= out[j + 1];
      }
      root = mul(root, 2);
    }
    return out;
  }
  function remainder(data, div) {
    var out = div.map(function () { return 0; });
    data.forEach(function (b) {
      var factor = b ^ out.shift();
      out.push(0);
      div.forEach(function (c, i) { out[i] ^= mul(c, factor); });
    });
    return out;
  }

  // The text as data bytes for the chosen version: mode, length, bytes, padding.
  function dataFor(bytes, ver) {
    var bits = [], capacity = dataBytes(ver) * 8, out = [], i, pad;
    function put(value, length) { for (var k = length - 1; k >= 0; k--) bits.push((value >>> k) & 1); }
    put(4, 4);
    put(bytes.length, ver < 10 ? 8 : 16);
    bytes.forEach(function (b) { put(b, 8); });
    put(0, Math.min(4, capacity - bits.length));
    put(0, (8 - bits.length % 8) % 8);
    for (pad = 0xEC; bits.length < capacity; pad ^= 0xEC ^ 0x11) put(pad, 8);
    for (i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join(""), 2));
    return out;
  }

  // Split into blocks, add check bytes to each, and interleave them.
  function withChecks(data, ver) {
    var count = BLOCKS[ver], ecc = ECC[ver], total = Math.floor(rawModules(ver) / 8);
    var shortCount = count - total % count, shortLen = Math.floor(total / count);
    var div = divisor(ecc), blocks = [], out = [], at = 0, i, j, part;
    for (i = 0; i < count; i++) {
      part = data.slice(at, at + shortLen - ecc + (i < shortCount ? 0 : 1));
      at += part.length;
      blocks.push(part.concat(i < shortCount ? [0] : [], remainder(part, div)));
    }
    for (i = 0; i < blocks[0].length; i++) {
      for (j = 0; j < count; j++) {
        if (i !== shortLen - ecc || j >= shortCount) out.push(blocks[j][i]);   // skip the filler of short blocks
      }
    }
    return out;
  }

  var MASKS = [
    function (x, y) { return (x + y) % 2 === 0; },
    function (x, y) { return y % 2 === 0; },
    function (x, y) { return x % 3 === 0; },
    function (x, y) { return (x + y) % 3 === 0; },
    function (x, y) { return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; },
    function (x, y) { return x * y % 2 + x * y % 3 === 0; },
    function (x, y) { return (x * y % 2 + x * y % 3) % 2 === 0; },
    function (x, y) { return ((x + y) % 2 + x * y % 3) % 2 === 0; }
  ];

  function build(codewords, ver) {
    var size = ver * 4 + 17, grid = [], fixed = [], x, y, i, j;
    for (y = 0; y < size; y++) { grid.push(new Array(size).fill(false)); fixed.push(new Array(size).fill(false)); }
    function set(x, y, dark) { grid[y][x] = !!dark; fixed[y][x] = true; }

    function finder(cx, cy) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var d = Math.max(Math.abs(dx), Math.abs(dy)), xx = cx + dx, yy = cy + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) set(xx, yy, d !== 2 && d !== 4);
      }
    }
    function format(mask) {
      var data = (1 << 3) | mask, rem = data, bits, k;   // 1 = error correction level L
      for (k = 0; k < 10; k++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      bits = ((data << 10) | rem) ^ 0x5412;
      function bit(n) { return (bits >>> n) & 1; }
      for (k = 0; k <= 5; k++) set(8, k, bit(k));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (k = 9; k < 15; k++) set(14 - k, 8, bit(k));
      for (k = 0; k < 8; k++) set(size - 1 - k, 8, bit(k));
      for (k = 8; k < 15; k++) set(8, size - 15 + k, bit(k));
      set(8, size - 8, 1);
    }

    // Fixed patterns: timing lines, the three corner finders, alignment squares, version number.
    for (i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    var align = [], count = Math.floor(ver / 7) + 2, step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (count * 2 - 2)) * 2, pos;
    if (ver > 1) { align = [6]; for (pos = size - 7; align.length < count; pos -= step) align.splice(1, 0, pos); }
    for (i = 0; i < align.length; i++) for (j = 0; j < align.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) continue;
      for (y = -2; y <= 2; y++) for (x = -2; x <= 2; x++) set(align[i] + x, align[j] + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    }
    format(0);   // reserves the places; the real bits are written once the mask is chosen
    if (ver >= 7) {
      var rem = ver, bits;
      for (i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
      bits = (ver << 12) | rem;
      for (i = 0; i < 18; i++) {
        x = size - 11 + i % 3; y = Math.floor(i / 3);
        set(x, y, (bits >>> i) & 1); set(y, x, (bits >>> i) & 1);
      }
    }

    // Data, in the zigzag from the bottom right corner.
    var n = 0, right, vert;
    for (right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (vert = 0; vert < size; vert++) for (j = 0; j < 2; j++) {
        x = right - j;
        y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!fixed[y][x] && n < codewords.length * 8) { grid[y][x] = ((codewords[n >>> 3] >>> (7 - (n & 7))) & 1) === 1; n++; }
      }
    }

    function flip(mask) {
      for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y)) grid[y][x] = !grid[y][x];
    }
    // How hard the result is to scan: long runs, blocks, finder look-alikes, uneven balance.
    function penalty() {
      var score = 0, dark = 0, x, y, k, line, run, text;
      for (k = 0; k < 2; k++) for (y = 0; y < size; y++) {
        line = [];
        for (x = 0; x < size; x++) line.push(k ? grid[x][y] : grid[y][x]);
        for (x = 1, run = 1; x <= size; x++) {
          if (x < size && line[x] === line[x - 1]) { run++; continue; }
          if (run >= 5) score += run - 2;
          run = 1;
        }
        text = "0000" + line.map(function (d) { return d ? 1 : 0; }).join("") + "0000";
        for (x = text.indexOf("10111010000"); x >= 0; x = text.indexOf("10111010000", x + 1)) score += 40;
        for (x = text.indexOf("00001011101"); x >= 0; x = text.indexOf("00001011101", x + 1)) score += 40;
      }
      for (y = 0; y < size; y++) for (x = 0; x < size; x++) {
        if (grid[y][x]) dark++;
        if (x + 1 < size && y + 1 < size && grid[y][x] === grid[y][x + 1] && grid[y][x] === grid[y + 1][x] && grid[y][x] === grid[y + 1][x + 1]) score += 3;
      }
      return score + Math.max(0, Math.ceil(Math.abs(dark * 20 - size * size * 10) / (size * size)) - 1) * 10;
    }

    var best = 0, least = Infinity, mask, score;
    for (mask = 0; mask < 8; mask++) {
      flip(mask); format(mask);
      score = penalty();
      if (score < least) { least = score; best = mask; }
      flip(mask);   // flipping twice restores the data
    }
    flip(best); format(best);
    return grid;
  }

  window.NotesQR = function (text) {
    var bytes = Array.prototype.slice.call(new TextEncoder().encode(String(text))), ver;
    for (ver = 1; ver <= 40; ver++) {
      if (4 + (ver < 10 ? 8 : 16) + bytes.length * 8 <= dataBytes(ver) * 8) return build(withChecks(dataFor(bytes, ver), ver), ver);
    }
    throw new Error("Too long for a QR code.");
  };
})();
