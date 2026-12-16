// raw/*.tsv（DM Wikiから取得したカード表）＋ raw/ruby/ruby.tsv（カード名の読み）→ data/cards.json
//  node tools/build-cards.js で書き出す。require すると build()（書き出す内容の文字列を返す）を使える（単体テストで data/cards.json と同じか確かめる）
//  data/cards.json は作られたファイル。直接直さず、raw/ のファイルを直してからこれで作り直す
const fs=require('fs'),path=require('path');
const dir=path.join(__dirname,'../raw');
function build(log=console.log){
const lines=fs.readdirSync(dir).filter(f=>f.endsWith('.tsv')).sort().flatMap(f=>fs.readFileSync(path.join(dir,f),'utf8').split('\n').filter(l=>l.trim()));
// 出典で半角のかぎかっこ（｢｣）が混じるカードがあるので、全角（「」）にそろえる（能力の文の読み取りが「」を前提にしている）
// パワーの「＋」（全角）も半角の「+」にそろえる（死蝶将軍レイラ・宣凶師レンティア）
const normText=(t)=>t.replace(/｢/g,'「').replace(/｣/g,'」').replace(/＋(?=[0-9])/g,'+');
const pad=(l)=>{const f=l.split('\t');while(f.length<9)f.push('');return f;};
// 取得時にブラウザ側で計算したチェックサム（転記ミスの検出用）
const CHECK={'DM-01..DM-05':[/^DM-0[1-5]/,3770539753],'DM-06..DM-09':[/^DM-0[6-9]/,2941352573],'DM-10..DM-13':[/^DM-1[0-3]/,225774114],'DM-14..DM-16':[/^DM-1[4-6]/,1617257693]};
const h=s=>{let x=0;for(const ch of s){x=(x*31+ch.codePointAt(0))>>>0}return x};
for(const [k,[re,want]] of Object.entries(CHECK)){const sum=lines.filter(l=>re.test(l)).map(l=>pad(l).join('\t')).reduce((a,l)=>(a+h(l))>>>0,0);log(k,sum===want?'checksum OK':'checksum MISMATCH');}
const firstByName={};
const cards=lines.map(l=>{const [id,name,rarity,civ,cost,type,races,power,text]=pad(l);
  const rs=races?races.replace(/\[サバイバー\]/,'/サバイバー').split('/'):[];
  const c={id,set:id.slice(0,5),name,rarity,civ:civ.split('/'),cost:+cost,type,races:rs,power:power||null,
    text:text.split('§').filter(t=>t&&!t.startsWith('※')).map(normText)};
  if(firstByName[name])c.reprintOf=firstByName[name];else firstByName[name]=id;
  return c;});
// ---- パック以外（プロモ・構築済みデッキ・特別なパック）: 最初から所持扱い ----
const exLines=fs.readFileSync(path.join(dir,'extra/extra.tsv'),'utf8').split('\n').filter(l=>l.trim());
const pad11=(l)=>{const f=l.split('\t');while(f.length<11)f.push('');return f;};
const exSum=exLines.map(l=>pad11(l).join('\t')).reduce((a,l)=>(a+h(l))>>>0,0);
log('EXTRA',exSum===2888213748?'checksum OK':'checksum MISMATCH');
// 取得データの補正（出典の「〃」を展開、公式戦使用不可の注記）
const SOURCE_FIX={'EX-010':'P24/Y2 月刊コロコロコミック2004年4月号付録（ゲームオリジナルカード。カードに公式戦使用不可の表記あり）'};
for(const l of exLines){const [id,name,rarity,civ,cost,type,races,power,text,origin,source]=pad11(l);
  const rs=races?races.replace(/\[サバイバー\]/,'/サバイバー').split('/').filter(Boolean):[];
  cards.push({id,set:'EXTRA',name,rarity,civ:civ.split('/'),cost:+cost,type,races:rs,power:power||null,
    text:text.split('§').filter(t=>t&&!t.startsWith('※')).map(normText),origin,source:SOURCE_FIX[id]||source.replace(/^P0?(\d+)\/＊/,'P$1/Y1').replace(/^P0(\d)\//,'P$1/')});}
// ---- カード名の読み（ルビ）：raw/ruby/ruby.tsv から、同じ名前のカードすべてに入れる（name の次の項目） ----
const ruby={};
for(const l of fs.readFileSync(path.join(dir,'ruby/ruby.tsv'),'utf8').split('\n')){if(!l.trim()||l.startsWith('#'))continue;const [n,r]=l.split('\t');if(n&&r)ruby[n]=r;}
const out=cards.map(c=>{if(!ruby[c.name])return c;const o={};for(const [k,v] of Object.entries(c)){o[k]=v;if(k==='name')o.ruby=ruby[c.name];}return o;});
const unused=Object.keys(ruby).filter(n=>!cards.some(c=>c.name===n));
if(unused.length)log('ruby.tsv にあってカードにない名前',unused.join(' '));
log('cards',out.length,'(pack',out.filter(c=>c.set!=='EXTRA').length,'+ extra',out.filter(c=>c.set==='EXTRA').length+')','ruby',out.filter(c=>c.ruby).length,'reprints',out.filter(c=>c.reprintOf).map(c=>c.id+'←'+c.reprintOf).join(' '));
return JSON.stringify({source:'DM Wiki (dmwiki.net) 2026-11-30 取得',cards:out,rubyNote:'ruby（カード名の読み）は raw/ruby/ruby.tsv から入れる。読みは DM Wiki の各カードのページの見出しに合わせる（2026-12-03・2026-12-17 取得）'},null,1)+'\n';
}
module.exports={build};
if(require.main===module)fs.writeFileSync(path.join(__dirname,'../data/cards.json'),build());
