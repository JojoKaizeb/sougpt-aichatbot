import { transform } from "sucrase";
import type { Source } from "../../../packages/contracts";
self.onmessage = (e: MessageEvent<Source>) => {
  try {
    const modules = Object.entries(e.data.files)
      .filter(([name]) => /\.[jt]sx?$/.test(name))
      .map(
        ([name, src]) =>
          JSON.stringify(name) +
          ":function(require,module,exports){\n" +
          transform(src, {
            transforms: ["typescript", "jsx", "imports"],
            production: true,
          }).code +
          "\n}",
      )
      .join(",");
    const code =
      "const React=SouReact.React;const mods={" +
      modules +
      '},cache=Object.create(null);function load(name){if(name==="react")return React;if(name==="react-dom/client")return {createRoot:SouReact.createRoot};name=name.replace(/^\\.\\//,"");const key=[name,name+".tsx",name+".jsx",name+".ts",name+".js"].find(k=>Object.hasOwn(mods,k));if(!key)throw Error("Unsupported import: "+name);if(cache[key])return cache[key].exports;const m={exports:{}};cache[key]=m;mods[key](load,m,m.exports);return m.exports}const entry=load(' +
      JSON.stringify(e.data.entrypoint) +
      ');if(entry.default)SouReact.createRoot(document.querySelector("#root")).render(React.createElement(entry.default));';
    self.postMessage({ code });
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};
