// buf.js — minimal Node-Buffer shim for the vendored JVM (classfile/jvm parse
// raw bytes with readUInt16BE etc.). Proxy over Uint8Array: numeric reads pass
// through, named methods are implemented via DataView.
const dec = new TextDecoder();

export function wrapBuf(u8) {
  if (!u8) return null;
  const bytes = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const methods = {
    readInt8: (o) => (bytes[o] << 24) >> 24,
    readUInt16BE: (o) => dv.getUint16(o, false),
    readInt16BE: (o) => dv.getInt16(o, false),
    readUInt32BE: (o) => dv.getUint32(o, false),
    readInt32BE: (o) => dv.getInt32(o, false),
    readFloatBE: (o) => dv.getFloat32(o, false),
    readDoubleBE: (o) => dv.getFloat64(o, false),
    readBigInt64BE: (o) => dv.getBigInt64(o, false),
    toString: (enc, a, b) => dec.decode(bytes.subarray(a ?? 0, b ?? bytes.length)),
    subarray: (...a) => wrapBuf(bytes.subarray(...a)),
    slice: (...a) => wrapBuf(bytes.slice(...a)),
  };
  return new Proxy(bytes, {
    get(t, p) {
      if (p in methods) return methods[p];
      if (p === "length" || p === "byteLength") return bytes.length;
      return t[p];
    },
  });
}
