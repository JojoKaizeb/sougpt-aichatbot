import tseslint from "typescript-eslint";
export default tseslint.config(
  { ignores: ["**/dist/**", "**/public/vendor/**"] },
  ...tseslint.configs.recommended,
);
