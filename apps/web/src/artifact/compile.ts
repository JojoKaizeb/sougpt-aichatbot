import { transform } from "sucrase";

self.onmessage = ({
  data,
}: MessageEvent<{
  files: Record<string, string>;
  entries: string[];
  react: boolean;
}>) => {
  try {
    const modules = Object.entries(data.files)
      .filter(([name]) => /\.(?:[jt]sx?|mjs|css|json)$/.test(name))
      .map(([name, source]) => {
        let code = "";
        if (name.endsWith(".css")) {
          code =
            "const style = document.createElement('style'); style.textContent = " +
            JSON.stringify(source) +
            "; document.head.append(style);";
        } else if (name.endsWith(".json")) {
          code = "module.exports = JSON.parse(" + JSON.stringify(source) + ");";
        } else {
          code = transform(source, {
            transforms: ["typescript", "jsx", "imports"],
            production: true,
            preserveDynamicImport: false,
          }).code;
        }
        return (
          "[" +
          JSON.stringify(name) +
          "]:function(require,module,exports){\n" +
          code +
          "\n}"
        );
      })
      .join(",");
    const code = `(()=>{
      const React = globalThis.SouReact?.React;
      const modules={${modules}}, cache=Object.create(null);
      function load(name) {
        if (React && name === "react") return React;
        if (React && name === "react-dom/client") return {createRoot:SouReact.createRoot};
        name = name.replace(/^\\.\\//, "");
        const key = [name, name+".tsx", name+".jsx", name+".ts", name+".js", name+".mjs"].find(k=>Object.hasOwn(modules,k));
        if (!key) throw Error("Unsupported import: "+name);
        if (cache[key]) return cache[key].exports;
        const module={exports:{}};
        cache[key]=module;
        modules[key](load,module,module.exports);
        return module.exports;
      }
      for (const name of ${JSON.stringify(data.entries)}) {
        const entry = load(name);
        if (${data.react} && entry.default && document.querySelector("#root"))
          SouReact.createRoot(document.querySelector("#root")).render(React.createElement(entry.default));
      }
    })();`;
    self.postMessage({ code });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
