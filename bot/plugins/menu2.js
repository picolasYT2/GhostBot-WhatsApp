import menu from "./menu.js";

export default {
  ...menu,
  name: "menu2",
  aliases: [],
  description: menu.description,

  execute(context) {
    let { args } = context;
    if (args[0] === "page") args = [];
    if (args[0] === "cat") {
      const slug = args[1] || "";
      try { args = [decodeURIComponent(slug)]; }
      catch { args = [slug]; }
    }
    return menu.execute({ ...context, args });
  }
};
