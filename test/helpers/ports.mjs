export function testPort(base) {
  const raw = process.env.DBTUNA_TEST_PORT_OFFSET ?? "0";
  if (!/^\d{1,4}$/.test(raw)) throw Error("Invalid DBTUNA_TEST_PORT_OFFSET.");
  const port = base + Number(raw);
  if (port > 65535) throw Error("Test port out of range.");
  return port;
}
