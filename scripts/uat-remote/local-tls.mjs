// Stands in for the tunnel on this computer only: HTTPS on 127.0.0.1, passed on to the gateway.
//   node scripts/uat-remote/local-tls.mjs <key.pem> <cert.pem> [port] [gateway-port]
import { createServer } from "node:https";
import { request } from "node:http";
import { readFileSync } from "node:fs";

const [key, cert, port = "3443", gateway = "3210"] = process.argv.slice(2);
createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  const up = request({ host: "127.0.0.1", port: Number(gateway), method: req.method, path: req.url, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on("error", () => res.writeHead(502).end());
  req.pipe(up);
}).listen(Number(port), "127.0.0.1", () => console.log(`https://127.0.0.1:${port} -> gateway :${gateway}`));
