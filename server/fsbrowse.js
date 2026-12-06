/* Navegação no sistema de arquivos local (somente leitura) para localizar projetos. */
const fs = require('fs');
const path = require('path');
const os = require('os');

const HIDE_DIRS = new Set(['node_modules', '$Recycle.Bin', 'System Volume Information', 'Windows', 'ProgramData']);

function listRoots() {
  const roots = [];
  if (process.platform === 'win32') {
    for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      const p = letter + ':\\';
      try { if (fs.existsSync(p)) roots.push(p); } catch (e) { /* ignora */ }
    }
  } else {
    roots.push('/');
  }
  try { if (os.homedir()) roots.push(os.homedir()); } catch (e) { /* ignora */ }
  roots.push(process.cwd());
  return [...new Set(roots)];
}

function resolveTarget(target) {
  if (!target) return listRoots()[0];
  // no Windows, "C:" vira "C:." — normaliza para a raiz do drive
  const trimmed = String(target).trim();
  const winDrive = /^([A-Za-z]):$/.exec(trimmed);
  const p = winDrive ? winDrive[1].toUpperCase() + ':\\' : trimmed;
  const resolved = path.resolve(p);
  return resolved;
}

function parentOf(p) {
  const norm = p.replace(/[\\/]+$/, '');
  if (/^[A-Za-z]:$/.test(norm)) return null;      // raiz de drive
  const parent = path.dirname(norm);
  if (parent === norm) return null;
  return parent;
}

function isGitDir(p) {
  try { return fs.existsSync(path.join(p, '.git')); } catch (e) { return false; }
}

function listDirs(target) {
  const resolved = resolveTarget(target);
  if (!fs.existsSync(resolved)) throw new Error('Pasta não encontrada nesta máquina: ' + target);
  if (!fs.statSync(resolved).isDirectory()) throw new Error('Não é uma pasta: ' + target);
  let entries;
  try { entries = fs.readdirSync(resolved, { withFileTypes: true }); }
  catch (e) { throw new Error('Não foi possível ler a pasta: ' + e.message); }
  const dirs = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    if (HIDE_DIRS.has(e.name)) continue;
    const full = path.join(resolved, e.name);
    dirs.push({ name: e.name, full, isGit: isGitDir(full) });
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return { path: resolved, parent: parentOf(resolved), entries: dirs };
}

function checkPath(target) {
  const resolved = resolveTarget(target);
  let exists = false, isDirectory = false, readable = false, error = null;
  try { exists = fs.existsSync(resolved); } catch (e) { error = e.message; }
  if (exists) {
    try { isDirectory = fs.statSync(resolved).isDirectory(); } catch (e) { error = e.message; }
    if (isDirectory) { try { fs.readdirSync(resolved); readable = true; } catch (e) { error = e.message; } }
  }
  const isGit = isDirectory ? isGitDir(resolved) : false;
  const hasOpencode = isDirectory
    ? fs.existsSync(path.join(resolved, 'opencode.json')) || fs.existsSync(path.join(resolved, 'opencode.jsonc')) || fs.existsSync(path.join(resolved, '.opencode'))
    : false;
  const suggestedName = resolved.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || resolved;
  return { path: resolved, exists, isDirectory, readable, isGit, hasOpencode, suggestedName, error };
}

module.exports = { listRoots, listDirs, checkPath, resolveTarget, parentOf, isGitDir };
