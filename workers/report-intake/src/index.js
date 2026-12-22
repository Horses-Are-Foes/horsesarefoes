import { connect } from "cloudflare:sockets";

const REPORT_RECIPIENT = "contact@horsesarefoes.com";
const MAX_REQUEST_BYTES = 8 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const SMTP_TIMEOUT_MS = 10000;
const ALLOWED_ORIGINS = new Set([
  "https://horsesarefoes.com",
  "https://www.horsesarefoes.com",
]);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

function requiredText(value, label, maxLength) {
  if (typeof value !== "string") {
    throw new RequestError(400, `${label} is required.`);
  }

  const text = value.replace(/\r\n?/g, "\n").trim();
  if (!text || text.length > maxLength) {
    throw new RequestError(400, `${label} is required and must be at most ${maxLength} characters.`);
  }
  return text;
}

function validateAttachment(value) {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new RequestError(400, "The attachment data is invalid.");
  }

  const { name, type, data } = value;
  if (typeof data !== "string"
      || data.length === 0
      || data.length % 4 !== 0
      || !/^[A-Za-z0-9+/]+={0,3}$/.test(data)) {
    throw new RequestError(400, "The attachment data is invalid.");
  }

  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  const size = (data.length / 4) * 3 - padding;
  if (size > MAX_ATTACHMENT_BYTES) {
    throw new RequestError(413, "The attachment is too large. The maximum is 5 MB.");
  }

  let filename = typeof name === "string" ? name : "";
  filename = filename.replace(/[^\x20-\x7E]/g, "_").trim();
  if (!filename) {
    filename = "attachment";
  }
  if (filename.length > 100) {
    filename = filename.slice(0, 100);
  }

  const contentType = typeof type === "string"
      && /^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/.test(type)
    ? type.toLowerCase()
    : "application/octet-stream";

  return { name: filename, type: contentType, data, size };
}

function validateReport(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new RequestError(400, "The report form data is invalid.");
  }

  if (typeof payload.website === "string" && payload.website.trim()) {
    throw new RequestError(400, "The report form data is invalid.");
  }

  const date = requiredText(payload.date, "Date of event", 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)
      || Number.isNaN(Date.parse(`${date}T00:00:00Z`))
      || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    throw new RequestError(400, "Date of event must be a valid date.");
  }

  if (payload.vision !== "yes" && payload.vision !== "no") {
    throw new RequestError(400, "Choose Yes or No for the vision question.");
  }

  return {
    nameOrAnonymous: requiredText(payload.nameOrAnonymous, "Name or Anonymous Report", 120),
    location: requiredText(payload.location, "Location of event", 300),
    date,
    techniques: requiredText(payload.techniques, "Psychic techniques", 2000),
    horseColor: requiredText(payload.horseColor, "Color of Horse", 100),
    vision: payload.vision,
    attachment: validateAttachment(payload.attachment),
  };
}

async function readPayload(request) {
  const contentLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    throw new RequestError(413, "The report is too large. Attachments must be 5 MB or smaller.");
  }

  const reader = request.body?.getReader();
  const chunks = [];
  let byteLength = 0;
  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > MAX_REQUEST_BYTES) {
        try {
          await reader.cancel();
        } catch (error) {
          console.warn("Could not cancel an oversized report request.", error);
        }
        throw new RequestError(413, "The report is too large. Attachments must be 5 MB or smaller.");
      }
      chunks.push(value);
    }
  }

  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let raw;
  try {
    raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new RequestError(400, "The report form data must be valid UTF-8.");
  }

  const contentType = (request.headers.get("Content-Type") || "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();

  if (contentType === "application/json") {
    try {
      return JSON.parse(raw);
    } catch {
      throw new RequestError(400, "The report form data is invalid.");
    }
  }

  if (contentType === "application/x-www-form-urlencoded") {
    return Object.fromEntries(new URLSearchParams(raw));
  }

  throw new RequestError(415, "Submit the report using the site form.");
}

function base64(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function wrapBase64(data) {
  const lines = [];
  for (let offset = 0; offset < data.length; offset += 76) {
    lines.push(data.slice(offset, offset + 76));
  }
  return lines.join("\r\n");
}

function formatEmail(report, sender) {
  const body = [
    "A new report was submitted through horsesarefoes.com.",
    "",
    `Name or Anonymous Report: ${report.nameOrAnonymous}`,
    `Location of event: ${report.location}`,
    `Date of event: ${report.date}`,
    `Psychic Technique(s) used against you:`,
    report.techniques,
    `Color of Horse: ${report.horseColor}`,
    "Did you see a vision of all material and physical realms being crushed below the hooves of the horse?:",
    report.vision === "yes" ? "Yes" : "No",
  ].join("\r\n");
  const encodedBody = wrapBase64(base64(body));
  const headers = [
    `Date: ${new Date().toUTCString()}`,
    `From: ${sender}`,
    `To: ${REPORT_RECIPIENT}`,
    "Subject: [HAF-013] Website report",
    "MIME-Version: 1.0",
  ];

  if (!report.attachment) {
    return [
      ...headers,
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      encodedBody,
    ].join("\r\n").replace(/(^|\r\n)\./g, "$1..");
  }

  const attachment = report.attachment;
  const boundary = `----=_HAF_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    encodedBody,
    `--${boundary}`,
    `Content-Type: ${attachment.type}; name="${attachment.name}"`,
    `Content-Disposition: attachment; filename="${attachment.name}"`,
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(attachment.data),
    `--${boundary}--`,
  ].join("\r\n").replace(/(^|\r\n)\./g, "$1..");
}

class SmtpSession {
  constructor(socket) {
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
    this.buffer = "";
  }

  async readLine() {
    while (true) {
      const end = this.buffer.indexOf("\r\n");
      if (end >= 0) {
        const line = this.buffer.slice(0, end);
        this.buffer = this.buffer.slice(end + 2);
        return line;
      }

      if (this.buffer.length > 4096) {
        throw new Error("SMTP response line exceeded the limit.");
      }

      let timer;
      try {
        const result = await Promise.race([
          this.reader.read(),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("SMTP server timed out.")), SMTP_TIMEOUT_MS);
          }),
        ]);
        if (result.done) throw new Error("SMTP server closed the connection.");
        this.buffer += new TextDecoder().decode(result.value, { stream: true });
      } finally {
        clearTimeout(timer);
      }
    }
  }

  async expect(expectedCodes, step) {
    let responseCode;
    const lines = [];

    for (let index = 0; index < 20; index += 1) {
      const line = await this.readLine();
      const match = line.match(/^(\d{3})([ -])/);
      if (!match) throw new Error("SMTP server returned a malformed response.");

      const code = Number(match[1]);
      if (responseCode !== undefined && code !== responseCode) {
        throw new Error("SMTP server returned an inconsistent response.");
      }
      responseCode = code;
      lines.push(line);

      if (match[2] === " ") {
        if (!expectedCodes.includes(code)) {
          throw new Error(`SMTP ${step} failed with response ${code}.`);
        }
        return lines.join("\n");
      }
    }

    throw new Error("SMTP server returned too many response lines.");
  }

  async command(value, expectedCodes, step) {
    await this.writer.write(new TextEncoder().encode(`${value}\r\n`));
    return this.expect(expectedCodes, step);
  }

  async writeData(value) {
    await this.writer.write(new TextEncoder().encode(value));
    return this.expect([250], "message delivery");
  }
}

function validateSmtpConfig(env) {
  const port = Number(env.SMTP_PORT);
  if (!env.SMTP_HOST || !/^[a-z0-9.-]+$/i.test(env.SMTP_HOST)
      || ![465, 587].includes(port)
      || !env.SMTP_USERNAME
      || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(env.SMTP_USERNAME)
      || !env.SMTP_PASSWORD) {
    throw new Error("SMTP configuration is incomplete or invalid.");
  }
  return { hostname: env.SMTP_HOST, port, username: env.SMTP_USERNAME, password: env.SMTP_PASSWORD };
}

async function sendEmail(smtp, report) {
  let socket = connect(
    { hostname: smtp.hostname, port: smtp.port },
    { secureTransport: smtp.port === 465 ? "on" : "starttls" },
  );

  try {
    await socket.opened;
    let session = new SmtpSession(socket);
    await session.expect([220], "greeting");
    await session.command("EHLO horsesarefoes.com", [250], "EHLO");

    if (smtp.port === 587) {
      await session.command("STARTTLS", [220], "TLS negotiation");
      socket = socket.startTls();
      await socket.opened;
      session = new SmtpSession(socket);
      await session.command("EHLO horsesarefoes.com", [250], "secure EHLO");
    }

    await session.command("AUTH LOGIN", [334], "authentication");
    await session.command(base64(smtp.username), [334], "username authentication");
    await session.command(base64(smtp.password), [235], "password authentication");
    await session.command(`MAIL FROM:<${smtp.username}>`, [250], "sender");
    await session.command(`RCPT TO:<${REPORT_RECIPIENT}>`, [250, 251], "recipient");
    await session.command("DATA", [354], "message data");
    await session.writeData(`${formatEmail(report, smtp.username)}\r\n.\r\n`);

    try {
      await session.command("QUIT", [221], "connection close");
    } catch (error) {
      console.warn("SMTP message was accepted, but QUIT did not complete.", error);
    }
  } finally {
    try {
      await socket.close();
    } catch (error) {
      console.warn("Could not close the SMTP socket cleanly.", error);
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const allowedOrigin = origin !== null
      && (ALLOWED_ORIGINS.has(origin) || origin === url.origin)
        ? origin
        : null;

    if (url.pathname !== "/api/report") {
      return jsonResponse({ ok: false, error: "Not found." }, 404);
    }
    if (request.method === "OPTIONS") {
      if (!allowedOrigin) {
        return jsonResponse({ ok: false, error: "Submit reports from the Horses Are Foes site." }, 403);
      }
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": allowedOrigin,
          "Access-Control-Allow-Methods": "POST",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "86400",
          "Vary": "Origin",
        },
      });
    }
    if (request.method !== "POST") {
      return jsonResponse({ ok: false, error: "Use POST to submit a report." }, 405, { Allow: "POST" });
    }
    if (!allowedOrigin) {
      return jsonResponse({ ok: false, error: "Submit reports from the Horses Are Foes site." }, 403);
    }

    const cors = {
      "Access-Control-Allow-Origin": allowedOrigin,
      "Vary": "Origin",
    };

    let smtp;
    try {
      smtp = validateSmtpConfig(env);
    } catch (error) {
      console.error("Report email service is not configured.", error);
      return jsonResponse({ ok: false, error: "Report email delivery is not configured yet." }, 503, cors);
    }

    let rateLimit;
    try {
      rateLimit = await env.REPORT_RATE_LIMITER.limit({
        key: request.headers.get("CF-Connecting-IP") || "unknown",
      });
    } catch (error) {
      console.error("Report rate limiter is unavailable.", error);
      return jsonResponse({ ok: false, error: "Report submission is temporarily unavailable." }, 503, cors);
    }
    if (!rateLimit.success) {
      return jsonResponse({ ok: false, error: "Too many reports. Please wait a minute and try again." }, 429, cors);
    }

    try {
      const payload = await readPayload(request);
      const report = validateReport(payload);
      await sendEmail(smtp, report);
      return jsonResponse({ ok: true, message: "Report sent." }, 201, cors);
    } catch (error) {
      if (error instanceof RequestError) {
        return jsonResponse({ ok: false, error: error.message }, error.status, cors);
      }
      console.error("Report email delivery failed.", error);
      return jsonResponse({
        ok: false,
        error: "The report could not be sent. Please try again or email contact@horsesarefoes.com.",
      }, 502, cors);
    }
  },
};
