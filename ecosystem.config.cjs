module.exports = {
  apps: [
    {
      name: "obs",
      script: "server/dist/index.js",
      cwd: __dirname,
      autorestart: true,
      max_memory_restart: "2G",
      env: {
        NODE_ENV: "production",
        PORT: 8787,
        HOST: "0.0.0.0",
        VAULT_PATH: "C:/Users/USER/repos/notes",
        DATA_DIR: "./data",
        WEBOBSIDIAN_PASSWORD: "admin",
        TRUST_PROXY: "true"
      }
    }
  ]
};
