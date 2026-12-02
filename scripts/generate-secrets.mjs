#!/usr/bin/env node
/**
 * Prints freshly generated secrets for .env.local, ready to paste.
 *   npm run env:secrets
 * Generate once; keep TICKET_ENCRYPTION_KEY and APP_HMAC_SECRET unchanged
 * after students have tickets (changing them invalidates existing QR codes).
 */
import { randomBytes } from "node:crypto";

console.log("# Paste these lines into .env.local (replace any existing lines with the same names):");
console.log(`TICKET_ENCRYPTION_KEY=${randomBytes(32).toString("base64")}`);
console.log(`APP_HMAC_SECRET=${randomBytes(32).toString("base64")}`);
console.log(`CRON_SECRET=${randomBytes(24).toString("hex")}`);
