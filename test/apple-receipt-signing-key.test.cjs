const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { execFileSync } = require("node:child_process");
const { X509Certificate } = require("node:crypto");
const V = require("../subscription-verifier.js");
test("a receipt certificate must hold the P-256 key Apple uses; an RSA one is refused", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "br-key-")), f = n => path.join(dir, n), ssl = (...a) => execFileSync("openssl", a, { stdio:"pipe" });
  try {
    const ec = ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:prime256v1"], rsa = ["-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"];
    ssl("genpkey", ...ec, "-out", f("root.key"));
    ssl("req", "-x509", "-new", "-key", f("root.key"), "-subj", "/CN=Test Root", "-days", "2", "-out", f("root.pem"));
    const der = n => new X509Certificate(fs.readFileSync(f(`${n}.pem`))).raw.toString("base64");
    const tried = (name, key) => {
      ssl("genpkey", ...key, "-out", f(`${name}.key`));
      ssl("req", "-new", "-key", f(`${name}.key`), "-subj", `/CN=${name}`, "-out", f(`${name}.csr`));
      ssl("x509", "-req", "-in", f(`${name}.csr`), "-CA", f("root.pem"), "-CAkey", f("root.key"), "-CAcreateserial", "-days", "2", "-out", f(`${name}.pem`));
      const b64 = v => Buffer.from(v).toString("base64url");
      return V.verifyAppleJws(`${b64(JSON.stringify({ alg:"ES256", x5c:[der(name), der("root")] }))}.${b64("{}")}.${"A".repeat(86)}`,
        { trustedRootCaPem:fs.readFileSync(f("root.pem"), "utf8"), allowPublicKeyOverride:false }).error;
    };
    assert.match(tried("rsa", rsa), /ES256 key/);
    assert.match(tried("ec", ec), /signature verification/, "the right kind of key gets past this check");
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});
