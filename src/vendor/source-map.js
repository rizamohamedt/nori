// Adapted from epoberezkin/json-source-map, index.js at
// 3e5886187624d662370a52a7e5e5e0d8d4aa4c05. Copyright (c) 2017 Evgeny Poberezkin.
// MIT terms in ../../notices/json-source-map-MIT.txt.
// Native JSON.parse validates the grammar and supplies values. This reduced
// walker only maps locations, detects duplicate keys and bounds nesting.
export function parseSource(source, maxDepth = 4) {
  const data = JSON.parse(source);
  const pointers = Object.create(null);
  let line = 0;
  let column = 0;
  let pos = 0;
  walk('', 0);
  return { data, pointers };

  function walk(ptr, depth) {
    if (depth > maxDepth) throw new SyntaxError('Nested beyond the batch schema.');
    whitespace();
    map(ptr, 'value');
    const char = getChar();
    switch (char) {
      case '"': skipString(); break;
      case '[': parseArray(ptr, depth); break;
      case '{': parseObject(ptr, depth); break;
      default:
        while (pos < source.length && /[a-z0-9E+.-]/.test(source[pos])) getChar();
    }
    map(ptr, 'valueEnd');
    whitespace();
  }

  function skipString() {
    for (let char = getChar(); char !== '"'; char = getChar()) {
      if (char === '\\') getChar();
    }
  }

  function whitespace() {
    loop:
      while (pos < source.length) {
        switch (source[pos]) {
          case ' ': column++; break;
          case '\t': column++; break;
          case '\r': column = 0; if (source[pos + 1] !== '\n') line++; break;
          case '\n': column = 0; line++; break;
          default: break loop;
        }
        pos++;
      }
  }

  function parseArray(ptr, depth) {
    whitespace();
    let i = 0;
    if (getChar() == ']') return;
    backChar();

    while (true) {
      const itemPtr = ptr + '/' + i;
      walk(itemPtr, depth + 1);
      whitespace();
      const char = getChar();
      if (char == ']') break;
      if (char != ',') throw new SyntaxError('Invalid delimiter.');
      whitespace();
      i++;
    }
  }

  function parseObject(ptr, depth) {
    whitespace();
    if (getChar() == '}') return;
    backChar();

    while (true) {
      const loc = getLoc();
      if (getChar() != '"') throw new SyntaxError('Invalid delimiter.');
      skipString();
      const key = JSON.parse(source.slice(loc.pos, pos));
      const propPtr = ptr + '/' + escapeJsonPointer(key);
      if (Object.hasOwn(pointers, propPtr)) {
        throw new SyntaxError('Duplicate field at line ' + (line + 1) + '.');
      }
      mapLoc(propPtr, 'key', loc);
      map(propPtr, 'keyEnd');
      whitespace();
      if (getChar() != ':') throw new SyntaxError('Invalid delimiter.');
      whitespace();
      walk(propPtr, depth + 1);
      whitespace();
      const char = getChar();
      if (char == '}') break;
      if (char != ',') throw new SyntaxError('Invalid delimiter.');
      whitespace();
    }
  }

  function getChar() {
    if (pos >= source.length) throw new SyntaxError('Unexpected end of JSON.');
    const char = source[pos];
    pos++;
    column++;
    return char;
  }

  function backChar() {
    pos--;
    column--;
  }

  function map(ptr, prop) {
    mapLoc(ptr, prop, getLoc());
  }

  function mapLoc(ptr, prop, loc) {
    pointers[ptr] = pointers[ptr] || {};
    pointers[ptr][prop] = loc;
  }

  function getLoc() {
    return {
      line: line,
      column: column,
      pos: pos
    };
  }

}

const ESC_0 = /~/g;
const ESC_1 = /\//g;
function escapeJsonPointer(str) {
  return str.replace(ESC_0, '~0')
            .replace(ESC_1, '~1');
}
