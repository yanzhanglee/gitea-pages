export function log(level, message, fields = {}) {
  const line = {
    ts: new Date().toISOString(),
    level,
    message,
    ...fields
  };
  process.stderr.write(`${JSON.stringify(line)}\n`);
}

export const logger = {
  info: (message, fields) => log("info", message, fields),
  warn: (message, fields) => log("warn", message, fields),
  error: (message, fields) => log("error", message, fields)
};
