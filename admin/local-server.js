"use strict";

const http = require("http");
const appHandler = require("./server");

const HOST = process.env.MEDHA_ADMIN_HOST || "127.0.0.1";
const PORT = Number(process.env.MEDHA_ADMIN_PORT || 3030);

const server = http.createServer(appHandler);
server.listen(PORT, HOST, () => {
  console.log(`MEDHA Local CMS & Preview Server running:`);
  console.log(`  Admin Panel:     http://${HOST}:${PORT}/admin/`);
  console.log(`  Student Preview: http://${HOST}:${PORT}/`);
});
