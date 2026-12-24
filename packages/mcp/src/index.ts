#!/usr/bin/env node
/**
 * PaidUp MCP server (stdio). Configure in Claude Desktop / Claude Code with:
 *   PAIDUP_API_URL  where PaidUp runs, e.g. http://localhost:3000 or your deployed URL
 *   PAIDUP_API_KEY  an API key from Settings → API keys (pu_live_...)
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createApi } from "./api.js";
import { createServer } from "./server.js";

const baseUrl = process.env.PAIDUP_API_URL;
const apiKey = process.env.PAIDUP_API_KEY;
if (!baseUrl || !apiKey) {
  // stdout is the MCP channel; errors go to stderr.
  console.error("PaidUp MCP: set PAIDUP_API_URL and PAIDUP_API_KEY (an API key from PaidUp Settings → API keys).");
  process.exit(1);
}

await createServer(createApi({ baseUrl, apiKey })).connect(new StdioServerTransport());
console.error(`PaidUp MCP server connected (API: ${baseUrl}).`);
