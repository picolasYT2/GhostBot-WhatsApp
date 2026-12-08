import QRCode from "qrcode";

const symbols = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const codes = ".- -... -.-. -.. . ..-. --. .... .. .--- -.- .-.. -- -. --- .--. --.- .-. ... - ..- ...- .-- -..- -.-- --.. ----- .---- ..--- ...-- ....- ..... -.... --... ---.. ----.".split(" ");
const toMorse = new Map([...symbols].map((char, i) => [char, codes[i]]));
const fromMorse = new Map([...toMorse].map(([char, code]) => [code, char]));

function calculate(text) {
  const compact = text.replaceAll(" ", "").replaceAll(",", ".").replaceAll("×", "*").replaceAll("÷", "/");
  const pieces = compact.match(/(?:\d+(?:\.\d*)?|\.\d+)|[()+*/^%-]/g) || [];
  if (!pieces.length || pieces.join("") !== compact || pieces.length > 100) throw new Error("invalid");
  let i = 0;
  function expression(min = 0) {
    const token = pieces[i++];
    let left;
    if (token === "(") {
      left = expression();
      if (pieces[i++] !== ")") throw new Error("parenthesis");
    } else if (token === "-" || token === "+") {
      left = (token === "-" ? -1 : 1) * expression(3);
    } else if (/^\.?\d/.test(token || "")) {
      left = Number(token);
    } else {
      throw new Error("operand");
    }
    const precedence = { "+": 1, "-": 1, "*": 2, "/": 2, "%": 2, "^": 3 };
    while ((precedence[pieces[i]] || 0) >= Math.max(1, min)) {
      const op = pieces[i++];
      const right = expression(precedence[op] + (op === "^" ? 0 : 1));
      switch (op) {
        case "+": left += right; break;
        case "-": left -= right; break;
        case "*": left *= right; break;
        case "/": left /= right; break;
        case "%": left %= right; break;
        case "^": left **= right; break;
      }
      if (!Number.isFinite(left)) throw new Error("range");
    }
    return left;
  }
  const answer = expression();
  if (i !== pieces.length || !Number.isFinite(answer)) throw new Error("invalid");
  return Number(answer.toPrecision(13));
}

export default [
  {
    name: "cal", aliases: ["calc", "calcular", "calculadora"], category: "tools",
    description: "Calcula operaciones con paréntesis. Ejemplo: .cal (8+2)*3.",
    execute({ message, args }) {
      try {
        if (args.join("").length > 180) throw new Error("length");
        return message.reply(`Resultado: *${calculate(args.join(" "))}*`);
      } catch {
        return message.reply("Usá .cal con números y operadores. Ejemplo: .cal (8+2)*3");
      }
    }
  },
  {
    name: "qrcode", aliases: ["qr"], category: "tools",
    description: "Convierte un enlace o texto en un QR.",
    async execute({ message, args, MessageMedia }) {
      const text = args.join(" ");
      if (!text || Buffer.byteLength(text) > 450) return message.reply("Usá .qrcode seguido de un texto o enlace breve.");
      const png = await QRCode.toBuffer(text, { width: 480, margin: 3, errorCorrectionLevel: "M" });
      return message.reply(new MessageMedia("image/png", png.toString("base64"), "ghost-qr.png"));
    }
  },
  {
    name: "morse", category: "tools", description: "Codifica y decodifica Morse. Usá .morse encode o decode.",
    execute({ message, args }) {
      const [mode, ...parts] = args;
      const text = parts.join(" ").trim();
      if (text.length > 450 || !text || !["encode", "decode"].includes(mode)) {
        return message.reply("Ejemplo: .morse encode Hola o .morse decode .... --- .-.. .-");
      }
      const result = mode === "decode"
        ? text.trim().split(/ *\/ */).map(word => word.split(/\s+/).map(code => fromMorse.get(code) || "?").join("")).join(" ")
        : text.toUpperCase().normalize("NFD").replace(/\p{M}/gu, "").split(/\s+/)
          .map(word => [...word].map(letter => toMorse.get(letter) || "?").join(" ")).join(" / ");
      return message.reply(result);
    }
  },
  {
    name: "readmore", aliases: ["spoiler"], category: "tools",
    description: "Separa una parte visible de un texto oculto.",
    execute({ message, args }) {
      const raw = args.join(" ");
      const bar = raw.indexOf("|");
      if (bar <= 0 || !raw.slice(bar + 1).trim() || raw.length > 800) {
        return message.reply("Usá .spoiler Texto visible | Texto oculto");
      }
      return message.reply("✦ " + raw.slice(0, bar).trim() + "\n" + "\u200e".repeat(4001) + "\n" + raw.slice(bar + 1).trim());
    }
  }
];
