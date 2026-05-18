export type RepairResult =
  | { ok: true; value: unknown; json: string }
  | { ok: false; error: string };

function stripCodeFence(input: string): string {
  const fence = input.match(/```(?:json|javascript|js)?\s*([\s\S]*?)```/i);
  return fence ? fence[1].trim() : input.trim();
}

function normalizeQuotes(input: string): string {
  return input
    .replace(/[\u201C\u201D\u2033]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");
}

function extractSingleJsonLike(input: string): string | null {
  let start = -1;
  let end = -1;
  let depth = 0;
  let inString = false;
  let quote = "";
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        inString = false;
        quote = "";
      }
      continue;
    }

    if (char === '"' || char === "'") {
      inString = true;
      quote = char;
      continue;
    }

    if (char === "{" || char === "[") {
      if (depth === 0) {
        if (start !== -1 && end !== -1) {
          return null;
        }
        if (start === -1) start = i;
      }
      depth += 1;
      continue;
    }

    if (char === "}" || char === "]") {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0) {
          end = i + 1;
        }
      }
    }
  }

  if (start === -1) return null;
  return (end === -1 ? input.slice(start) : input.slice(start, end)).trim();
}

type Token =
  | { type: "punct"; value: "{" | "}" | "[" | "]" | ":" | "," }
  | { type: "string"; value: string }
  | { type: "number"; value: string }
  | { type: "bareword"; value: string };

type Context = {
  type: "object" | "array";
  state: "keyOrEnd" | "colon" | "valueOrEnd" | "commaOrEnd";
};

function tokenizeJsonish(input: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const char = input[i];

    if (/\s/.test(char)) {
      i += 1;
      continue;
    }

    if (char === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n") i += 1;
      continue;
    }

    if (char === "/" && input[i + 1] === "*") {
      const end = input.indexOf("*/", i + 2);
      if (end === -1) return null;
      i = end + 2;
      continue;
    }

    if (char === "{" || char === "}" || char === "[" || char === "]" || char === ":" || char === ",") {
      tokens.push({ type: "punct", value: char });
      i += 1;
      continue;
    }

    if (char === '"' || char === "'") {
      const quote = char;
      let value = "";
      let escaped = false;
      i += 1;

      while (i < input.length) {
        const current = input[i];

        if (escaped) {
          switch (current) {
            case "n":
              value += "\n";
              break;
            case "r":
              value += "\r";
              break;
            case "t":
              value += "\t";
              break;
            case "b":
              value += "\b";
              break;
            case "f":
              value += "\f";
              break;
            default:
              value += current;
          }
          escaped = false;
          i += 1;
          continue;
        }

        if (current === "\\") {
          escaped = true;
          i += 1;
          continue;
        }

        if (current === quote) {
          tokens.push({ type: "string", value: JSON.stringify(value) });
          i += 1;
          break;
        }

        value += current;
        i += 1;
      }

      if (i > input.length || input[i - 1] !== quote) {
        return null;
      }

      continue;
    }

    const numberMatch = input.slice(i).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
    if (numberMatch) {
      tokens.push({ type: "number", value: numberMatch[0] });
      i += numberMatch[0].length;
      continue;
    }

    const barewordMatch = input.slice(i).match(/^[A-Za-z_$][\w$-]*/);
    if (barewordMatch) {
      tokens.push({ type: "bareword", value: barewordMatch[0] });
      i += barewordMatch[0].length;
      continue;
    }

    return null;
  }

  return tokens;
}

function jsonishToJson(input: string): string {
  const tokens = tokenizeJsonish(input);
  if (!tokens || tokens.length === 0) return input;

  const output: string[] = [];
  const stack: Context[] = [];
  let rootStarted = false;
  let rootFinished = false;

  const markValueConsumed = () => {
    const parent = stack[stack.length - 1];
    if (parent) {
      parent.state = "commaOrEnd";
    } else {
      rootStarted = true;
    }
  };

  const canCloseCurrent = (context: Context): boolean =>
    context.type === "object"
      ? context.state === "keyOrEnd" || context.state === "commaOrEnd"
      : context.state === "valueOrEnd" || context.state === "commaOrEnd";

  const acceptValueToken = (value: string): boolean => {
    if (rootFinished) return false;

    const context = stack[stack.length - 1];
    if (!context) {
      if (rootStarted) return false;
      output.push(value);
      rootStarted = true;
      rootFinished = true;
      return true;
    }

    if (context.type === "object" && context.state === "keyOrEnd") {
      return false;
    }

    if (context.state !== "valueOrEnd") {
      return false;
    }

    output.push(value);
    markValueConsumed();
    return true;
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const next = tokens[index + 1];

    while (
      token.type === "punct" &&
      (token.value === "}" || token.value === "]") &&
      stack.length > 0
    ) {
      const context = stack[stack.length - 1];
      const mismatched =
        (token.value === "}" && context.type === "array") ||
        (token.value === "]" && context.type === "object");

      if (!mismatched) break;
      if (!canCloseCurrent(context)) return input;

      output.push(context.type === "object" ? "}" : "]");
      stack.pop();
      if (stack.length === 0) rootFinished = true;
    }

    const context = stack[stack.length - 1];
    const isMatchingCloser =
      token.type === "punct" &&
      ((token.value === "}" && context?.type === "object") ||
        (token.value === "]" && context?.type === "array"));

    if (context?.state === "commaOrEnd" && token.type !== "punct") {
      output.push(",");
      context.state = context.type === "object" ? "keyOrEnd" : "valueOrEnd";
    }

    if (
      context?.state === "commaOrEnd" &&
      token.type === "punct" &&
      token.value !== "," &&
      !isMatchingCloser
    ) {
      output.push(",");
      context.state = context.type === "object" ? "keyOrEnd" : "valueOrEnd";
    }

    const active = stack[stack.length - 1];

    if (token.type === "punct") {
      if (token.value === ",") {
        if (!active || active.state !== "commaOrEnd") return input;
        output.push(",");
        active.state = active.type === "object" ? "keyOrEnd" : "valueOrEnd";
        continue;
      }

      if (token.value === ":") {
        if (!active || active.type !== "object" || active.state !== "colon") return input;
        output.push(":");
        active.state = "valueOrEnd";
        continue;
      }

      if (token.value === "{") {
        if (!acceptValueToken("{")) return input;
        rootFinished = false;
        stack.push({ type: "object", state: "keyOrEnd" });
        continue;
      }

      if (token.value === "[") {
        if (!acceptValueToken("[")) return input;
        rootFinished = false;
        stack.push({ type: "array", state: "valueOrEnd" });
        continue;
      }

      if (token.value === "}" || token.value === "]") {
        if (!active) return input;
        if (!canCloseCurrent(active)) return input;
        if (
          (token.value === "}" && active.type !== "object") ||
          (token.value === "]" && active.type !== "array")
        ) {
          return input;
        }

        output.push(token.value);
        stack.pop();
        if (stack.length === 0) rootFinished = true;
        continue;
      }
    }

    if (active?.type === "object" && active.state === "keyOrEnd") {
      if (!(token.type === "string" || token.type === "bareword") || next?.type !== "punct" || next.value !== ":") {
        return input;
      }

      output.push(token.type === "string" ? token.value : JSON.stringify(token.value));
      active.state = "colon";
      continue;
    }

    if (token.type === "string") {
      if (!acceptValueToken(token.value)) return input;
      continue;
    }

    if (token.type === "number") {
      if (!acceptValueToken(token.value)) return input;
      continue;
    }

    if (token.type === "bareword") {
      const normalized =
        token.value === "True"
          ? "true"
          : token.value === "False"
            ? "false"
            : token.value === "None" || token.value === "undefined"
              ? "null"
              : token.value;

      if (!["true", "false", "null"].includes(normalized)) {
        return input;
      }

      if (!acceptValueToken(normalized)) return input;
    }
  }

  while (stack.length > 0) {
    const context = stack[stack.length - 1];
    if (!canCloseCurrent(context)) return input;

    output.push(context.type === "object" ? "}" : "]");
    stack.pop();
  }

  return output.join("");
}

export function repairJson(input: string): RepairResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, error: "Paste JSON to repair." };
  }

  const normalized = normalizeQuotes(trimmed);
  const stripped = stripCodeFence(normalized);
  const extracted = extractSingleJsonLike(stripped);
  const candidates = [stripped, extracted, extracted ? jsonishToJson(extracted) : null].filter(
    (candidate): candidate is string => Boolean(candidate)
  );

  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate);
      return { ok: true, value, json: JSON.stringify(value, null, 2) };
    } catch {
      continue;
    }
  }

  return {
    ok: false,
    error: "Could not repair this into valid JSON. Check for missing values or deeply broken syntax."
  };
}
