import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, copyFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, delimiter} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

test('Windows: flere Node-stier, fire starter og separat gendannelse', {
  skip:process.platform!=='win32',timeout:60000
}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'DamperIT & Windows-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const work=join(dir,'damperit','_erhverv_checkout');
  await mkdir(work,{recursive:true});
  for(const name of ['apv/test','tidsreg/server/test']){
    await mkdir(join(dir,name),{recursive:true});
    await writeFile(join(dir,name,'checkout-fixture.js'),'');
  }
  const script=await readFile(new URL('./windows-test.ps1',import.meta.url),'utf8');
  await writeFile(join(work,'windows-test.ps1'),script.replace('-WindowStyle Normal','-WindowStyle Hidden'));
  await copyFile(new URL('./snapshot.mjs',import.meta.url),join(work,'snapshot.mjs'));
  // No network, real credentials or installed databases in the child process.
  await writeFile(join(work,'start.mjs'),`
    import {mkdirSync,writeFileSync,appendFileSync} from 'node:fs';
    import {DatabaseSync} from 'node:sqlite';
    import {join} from 'node:path';
    import {coldCopy} from './snapshot.mjs';
    const root=process.env.DAMPERIT_TEST_ROOT;
    mkdirSync(root,{recursive:true});
    writeFileSync(join(root,'.sandbox'),'DamperIT-local-test-v1');
    const db=new DatabaseSync(join(root,'products.sqlite'));
    db.exec('CREATE TABLE IF NOT EXISTS tenants(id TEXT,product TEXT,port INTEGER)');
    db.close();
    const orders=new DatabaseSync(join(root,'orders.sqlite'));
    orders.exec('CREATE TABLE IF NOT EXISTS runs(x INTEGER); INSERT INTO runs VALUES (1)');
    const n=orders.prepare('SELECT count(*) n FROM runs').get().n;
    orders.close();
    coldCopy(root,root+'-backup-'+n);
    appendFileSync('starts.txt',String(n));
  `);
  await writeFile(join(work,'run.ps1'),`
    $ErrorActionPreference='Stop'
    $env:LOCALAPPDATA=(Get-Item -LiteralPath ../..).FullName.ToLowerInvariant()
    $env:TEST_PHONE_ENABLED='yes'
    function Read-Host([string]$Prompt,[switch]$AsSecureString) {
      if ($AsSecureString) { return ConvertTo-SecureString 'rk_test_offline' -AsPlainText -Force }
      return 'offline'
    }
    & ./windows-test.ps1 -Persistent -RestartTest
  `);
  const env={...process.env};
  for(const key of Object.keys(env)){
    if(/^(stripe_|test_smtp_|damperit_|node_test_context|node_options|localappdata$|path$)/i.test(key)) delete env[key];
  }
  const bin=dirname(process.execPath);
  env.PATH=[bin,bin,process.env.PATH].join(delimiter);
  env.LOCALAPPDATA=dir;
  await promisify(execFile)('pwsh.exe',['-NoProfile','-NonInteractive','-File','./run.ps1'],
    {cwd:work,env,windowsHide:true,timeout:50000});
  assert.equal(await readFile(join(work,'starts.txt'),'utf8'),'1234');
  const files=await readdir(dir);
  assert.equal(files.filter(f=>f.includes('-backup-')).length,4);
  assert.equal(files.filter(f=>f.startsWith('DamperIT-Checkout-Sandbox')).length,0);
  assert.equal(files.filter(f=>f.includes('-restored-')&&!f.includes('-backup-')).length,1);
});
