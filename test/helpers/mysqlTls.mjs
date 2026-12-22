import { createHash } from "node:crypto";

// Generate a private test CA and server key inside the owned container only.
export function configureMysqlTls(container, password) {
  const script = [
    "set -eu",
    "mkdir -p /tmp/dbtuna-tls",
    "cd /tmp/dbtuna-tls",
    "openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -days 1 -subj /CN=DBTuna-Test-CA >/dev/null 2>&1",
    "openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj /CN=localhost >/dev/null 2>&1",
    "printf 'subjectAltName=IP:127.0.0.1,DNS:localhost\\nextendedKeyUsage=serverAuth\\n' > extensions",
    "openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out server.pem -days 1 -extfile extensions >/dev/null 2>&1",
    "chown -R mysql:mysql /tmp/dbtuna-tls",
    "chmod 600 server.key ca.key",
  ].join("; ");
  container.command([
    "exec",
    "--user",
    "0",
    container.name,
    "sh",
    "-c",
    script,
  ]);
  const root = createHash("sha256")
    .update("dbtuna-root:" + password)
    .digest("hex");
  container.command(
    [
      "exec",
      "--env",
      "MYSQL_PWD",
      container.name,
      "mysql",
      "-uroot",
      "-e",
      "SET GLOBAL ssl_ca='/tmp/dbtuna-tls/ca.pem'; SET GLOBAL ssl_cert='/tmp/dbtuna-tls/server.pem'; SET GLOBAL ssl_key='/tmp/dbtuna-tls/server.key'; SET GLOBAL local_infile=1; ALTER INSTANCE RELOAD TLS;",
    ],
    { env: { ...process.env, MYSQL_PWD: root } },
  );
  return container.command([
    "exec",
    container.name,
    "cat",
    "/tmp/dbtuna-tls/ca.pem",
  ]);
}
