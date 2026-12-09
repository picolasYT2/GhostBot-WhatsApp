import code from "./code.js";

export default {
  name: "qr",
  category: "subbots",
  description: "Vincula un subbot con un QR enviado por privado.",
  execute(context) {
    return code.execute(context, { qrOnly: true });
  }
};
