module.exports = {
  apps: [{
    name: 'vfp',
    script: './server/server.js',
    cwd: __dirname,
    interpreter: 'node',
    autorestart: true,
    watch: false,
    max_restarts: 20,
    min_uptime: '10s',
    restart_delay: 2000,
    env: {
      NODE_ENV: 'production',
      PORT: 3130
    }
  }]
};
