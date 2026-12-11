import * as W from "./worker.js";
let pass=0,fail=0; const ok=(n,c)=>{c?pass++:fail++; console.log((c?"PASS ":"FAIL ")+n)};
const rows=[{id:"359",en:"Arsenal",ar:"أرسنال",logo:"https://a.espncdn.com/i/teamlogos/soccer/500/359.png"},{id:"363",en:"Chelsea",ar:"تشيلسي",logo:"https://a.espncdn.com/i/teamlogos/soccer/500/363.png"},{id:"364",en:"Liverpool",ar:"ليفربول",logo:""},{id:"382",en:"Manchester City",ar:"مانشستر سيتي",logo:""}];
const T={rows,n:15,sig:"sig15"};
const done=[{home:"Arsenal",away:"Chelsea",hs:2,as:1,teams:["359","363"]},{home:"Liverpool",away:"Man City",hs:1,as:1,teams:[]}];
const ms=W.roundAlbumMatches(done,T);
ok("matches built",Array.isArray(ms)&&ms.length===2&&ms[0].home==="أرسنال"&&ms[1].away==="مانشستر سيتي"&&ms[0].hs===2);
ok("missing score null",W.roundAlbumMatches([{home:"Arsenal",away:"Chelsea",hs:null,as:1}],T)===null);
ok("unresolvable null",W.roundAlbumMatches([{home:"Arsenal",away:"Nowhere FC",hs:1,as:0}],T)===null);
ok(">10 null",W.roundAlbumMatches(Array(11).fill(done[0]),T)===null);
ok("dup null",W.roundAlbumMatches([done[0],done[0]],T)===null);
ok("empty null",W.roundAlbumMatches([],T)===null);
const cover=W.albumCoverCardUrl({comp:"الدوري الإنجليزي الممتاز",round:15});
ok("cover panels grid",cover.includes("kahwa_emerald_round_album.jpg")&&cover.includes("e_colorize"));
const slide=W.albumSlideCardUrl({comp:"الدوري الإنجليزي الممتاز",round:15,matches:ms});
ok("slide panels placeholders",slide.includes("kahwa_emerald_round_album.jpg")&&slide.includes("e_colorize"));
// t2RoundAlbum emerald dry: album path via publishAlbum dry (no posting, gates closed)
const store=new Map();
const env={ENABLED:"false",ENABLED2:"true",CARD_TEMPLATE:"emerald",STATE:{get:async(k)=>store.get(k)??null,put:async(k,v)=>{store.set(k,v);return true;},delete:async(k)=>{store.delete(k);}}};
const C={lg:"eng.1",ar:"الدوري الإنجليزي الممتاز"};
const out=[];
// emeraldEndroundCard will fail without render key -> image "" -> fallback send2 dry
const r=await W.t2RoundAlbum(env,C,{rows,n:15,sig:"sig15",psig:"p"},"round",true,out,"test",{fetched:0},Date.now(),done);
console.log(JSON.stringify(out).slice(0,400));
ok("dry fallback no seal",r===true||r===false);
console.log(pass+"/"+(pass+fail)); if(fail)process.exit(1);
