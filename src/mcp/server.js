#!/usr/bin/env node
// stdio entry point. Add to Claude Desktop / Claude Code / any MCP client:
//   { "command": "node", "args": ["/path/to/agent-checkout-demo/src/mcp/server.js"] }
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createCommerce } from '../core/index.js';
import { createMcpServer } from './tools.js';

const commerce = createCommerce();
const server = createMcpServer(commerce);
await server.connect(new StdioServerTransport());
console.error('agent-checkout-demo MCP server ready on stdio');
