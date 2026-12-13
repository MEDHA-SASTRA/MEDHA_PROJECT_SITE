"use strict";

const adminHandler = require("../lib/admin-handler");

module.exports = async function handler(req, res) {
  try {
    const host = (req.headers && req.headers.host) || "localhost";
    const parsedUrl = new URL(req.url || "/api/auth/session", `https://${host}`);
    return await adminHandler.handleApi(req, res, parsedUrl);
  } catch (err) {
    console.error("[MEDHA Admin Vercel API Error]", err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: err.message || "Internal server error" }));
    }
  }
};
