const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const windowsDir = process.env.WINDIR || 'C:\\Windows';
const compilerCandidates = [
  path.join(windowsDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
  path.join(windowsDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe')
];
const compiler = compilerCandidates.find((candidate) => fs.existsSync(candidate));

if (!compiler) {
  throw new Error('Windows C# compiler was not found. Install .NET Framework 4.x developer tools.');
}

const source = path.join(projectRoot, 'native', 'ClipNest.Native.cs');
const output = path.join(projectRoot, 'assets', 'ClipNest.Native.exe');
fs.mkdirSync(path.dirname(output), { recursive: true });

const result = spawnSync(compiler, [
  '/nologo',
  '/target:exe',
  '/optimize+',
  '/reference:System.Windows.Forms.dll',
  `/out:${output}`,
  source
], { stdio: 'inherit' });

if (result.status !== 0) process.exit(result.status || 1);
console.log(`Built ${output}`);
