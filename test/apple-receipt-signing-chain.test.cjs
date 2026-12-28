const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { execFileSync } = require("node:child_process");
const { X509Certificate } = require("node:crypto");
const V = require("../subscription-verifier.js");
const b64 = v => Buffer.from(v).toString("base64url");
const head = x5c => `${b64(JSON.stringify({ alg:"ES256", x5c }))}.${b64("{}")}.${"A".repeat(86)}`;

test("Apple's public App Store chain is trusted with or without a configured root; incomplete chains are not", () => {
  const c = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/apple-chain.json"), "utf8"));
  const pem = new X509Certificate(Buffer.from(c.root, "base64")).toString();
  for (const trustedRootCaPem of [null, pem, pem.replace(/\n/g, "\\n")]) {
    const at = { nowMs:c.validAt, trustedRootCaPem };
    // The chain passes, so the only thing left to fail is our made-up signature.
    assert.match(V.verifyAppleJws(head([c.leaf, c.intermediate, c.root]), at).error, /signature verification/);
    assert.equal(V.verifyAppleJws(head([c.intermediate, c.root]), at).ok, false);
  }
  assert.match(V.verifyAppleJws(head([c.leaf, c.intermediate]), { nowMs:c.validAt, trustedRootCaPem:null }).error, /not anchored/);
  assert.match(V.verifyAppleJws(head([c.leaf, c.intermediate, c.root]), { nowMs:c.validAt, trustedRootCaPem:"junk" }).error, /Invalid/);
});

test("another certificate from the same Apple root can't sign a receipt, and neither can a non-ES256 key", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "br-chain-")), f = n => path.join(dir, n), ssl = (...a) => execFileSync("openssl", a, { stdio:"pipe" });
  try {
    const cert = (name, issuer, key, ext) => {
      ssl("genpkey", ...key, "-out", f(`${name}.key`));
      const subj = `/CN=${name}/O=${name === "leaf" || name === "rsa" ? "Some Developer" : "Apple Inc."}`;
      if (!issuer) ssl("req", "-x509", "-new", "-key", f(`${name}.key`), "-subj", subj, "-days", "2", "-out", f(`${name}.pem`));
      else {
        ssl("req", "-new", "-key", f(`${name}.key`), "-subj", subj, "-out", f(`${name}.csr`));
        fs.writeFileSync(f(`${name}.ext`), `${ext}=DER:0500\n`);
        ssl("x509", "-req", "-in", f(`${name}.csr`), "-CA", f(`${issuer}.pem`), "-CAkey", f(`${issuer}.key`), "-CAcreateserial", "-days", "2", "-extfile", f(`${name}.ext`), "-out", f(`${name}.pem`));
      }
      return new X509Certificate(fs.readFileSync(f(`${name}.pem`))).raw.toString("base64");
    };
    const ec = ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:prime256v1"], rsaKey = ["-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"];
    const root = cert("root", null, ec), mid = cert("mid", "root", ec, "1.2.840.113635.100.6.2.1");
    const developer = cert("leaf", "mid", ec, "1.2.840.113635.100.6.1.13"), rsa = cert("rsa", "mid", rsaKey, "1.2.840.113635.100.6.11.1");
    const at = { trustedRootCaPem:fs.readFileSync(f("root.pem"), "utf8"), allowPublicKeyOverride:false };
    assert.match(V.verifyAppleJws(head([developer, mid, root]), at).error, /not an App Store signing chain/);
    assert.match(V.verifyAppleJws(head([rsa, mid, root]), at).error, /ES256 key/);
    const appStore = cert("store", "mid", ec, "1.2.840.113635.100.6.11.1");
    assert.match(V.verifyAppleJws(head([appStore, mid, root]), at).error, /signature verification/);
    assert.match(V.verifyAppleJws(head([appStore, mid, root]), { ...at, trustedRootCaPem:null }).error, /not anchored/, "a look-alike root isn't Apple's");
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});
