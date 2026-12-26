// Vite bundles every dependency into dist, so there are no node modules to install, rebuild or ship. Returning false makes
// electron-builder skip looking for them, which on Windows runs an encoded PowerShell command that security software may block.
exports.default = async () => false;
