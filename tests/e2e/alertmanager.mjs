// A fake Alertmanager for the browser tests: it takes the alerts the server posts for a contact message and answers
// 200, as a healthy relay does. A message whose alert description contains `simulate relay failure` is answered 500,
// so a test can make one send fail without any shared mode: the marker travels with the message itself. Nothing is
// delivered anywhere.
import { createServer } from "node:http";

const MARKER = "simulate relay failure";
const PORT = 4182;

const server = createServer((req, res) => {
  if (req.method !== "POST" || req.url !== "/api/v2/alerts") {
    res.writeHead(req.method === "GET" && req.url === "/" ? 200 : 404).end();
    return;
  }
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    let alerts = [];
    try {
      alerts = JSON.parse(body);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const fails = alerts.some((a) => String(a?.annotations?.description ?? "").includes(MARKER));
    res.writeHead(fails ? 500 : 200, { "content-type": "text/plain" }).end(fails ? "relay failure" : "");
  });
});

server.listen(PORT, "127.0.0.1");
