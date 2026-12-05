// src/ と data/ を1枚のHTML（index.html と dist/index.html）にまとめる
const fs=require('fs'),p=require('path'),r=(f)=>fs.readFileSync(p.join(__dirname,'..',f),'utf8');
const js=(s)=>s.replace(/<\/script/gi,'<\\/script');
const json=(f)=>JSON.stringify(JSON.parse(r(f))).replace(/</g,'\\u003c');
const out=r('src/index.template.html')
 .replace('/*CSS*/',()=>r('src/app.css')).replace('/*CARDS*/',()=>json('data/cards.json')).replace('/*EFFECTDATA*/',()=>json('data/effects.json')).replace('/*SETS*/',()=>json('data/sets.json')).replace('/*STARTER*/',()=>json('data/starter-decks.json')).replace('/*REGULATION*/',()=>json('data/regulation.json'))
 .replace('/*ENGINE*/',()=>js(r('src/engine.js'))).replace('/*STORAGE*/',()=>js(r('src/storage.js'))).replace('/*BATTLE*/',()=>js(r('src/battle-state.js'))).replace('/*EFFECTS*/',()=>js(r('src/effects.js'))).replace('/*PARSE*/',()=>js(r('src/effect-parse.js'))).replace('/*APP*/',()=>js(r('src/app.js')));
fs.mkdirSync(p.join(__dirname,'../dist'),{recursive:true});fs.writeFileSync(p.join(__dirname,'../dist/index.html'),out);
// GitHub Pages ではリポジトリ直下の index.html を公開する（対戦の通信部分 src/net.js はそこから読み込む）
fs.writeFileSync(p.join(__dirname,'../index.html'),out);
console.log('index.html / dist/index.html',out.length,'bytes');
