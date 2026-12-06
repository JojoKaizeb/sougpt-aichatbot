import tseslint from "typescript-eslint";
export default tseslint.config(
  { ignores: ["**/dist/**", "**/public/artifact-vendor/**"] },
  ...tseslint.configs.recommended,
);
