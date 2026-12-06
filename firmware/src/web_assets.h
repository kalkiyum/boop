#pragma once
// The device's status page and its stylesheet, served from flash. No external
// fonts, scripts or images: the page works on a network without internet.
// Balances are read by the browser from Concordium's public wallet-proxy and
// shown as information only.

// The Boop mascot (button with a check), redrawn from the brand logo. The tile
// (rect) is drawn only where the page does not hide it (the favicon keeps one).
#define BOOP_LOGO_SVG R"SVG(<svg class="logo" viewBox="330 200 640 570" aria-hidden="true"><rect x="330" y="200" width="640" height="570" rx="120" fill="#faf8f5"/><g stroke="#12131a" stroke-linecap="round" stroke-linejoin="round"><path d="M428 445L366 590Q348 652 386 690Q455 745 622 745Q790 745 858 690Q896 652 878 590L816 445Z" fill="#12131a" stroke="none"/><path d="M440 505L404 600Q396 640 430 656L815 656Q849 640 840 600L804 505Z" fill="#faf8f5" stroke="none"/><path d="M430 660Q428 590 455 572Q480 560 520 572Q570 584 622 584Q674 584 724 572Q764 560 790 572Q816 590 815 660Z" fill="#12131a" stroke="none"/><path d="M530 648Q534 618 558 618Q582 618 586 648M668 648Q672 618 696 618Q720 618 724 648" fill="none" stroke="#faf8f5" stroke-width="11"/><ellipse cx="623" cy="462" rx="203" ry="92" fill="#faf8f5" stroke-width="24"/><ellipse cx="623" cy="459" rx="172" ry="76" fill="#6ff2a2" stroke-width="10"/><path d="M561 460L606 496L694 424" fill="none" stroke-width="22"/><path d="M770 246L748 312M878 300L822 356M926 402L862 418" fill="none" stroke-width="24"/></g></svg>)SVG"

const char STYLE[] PROGMEM = R"CSS(
@font-face{font-family:Poppins;src:url(/poppins.woff2) format("woff2");font-weight:700;font-style:normal;font-display:swap}
:root{color-scheme:light;--bg:#f7f5f0;--s1:#fff;--s2:#f5f2eb;--s3:#ece8df;--line:#e7e2d7;--line2:#d6cfc1;--ink:#12131a;--text:#12131a;--muted:#5a5f6a;--faint:#9ba0a8;
--mint:#6ff2a2;--pri:#6ff2a2;--on-pri:#12131a;--ok:#127f48;--ok-bg:#e3f9ea;--warn:#a15c00;--warn-bg:#fff4d9;--warn-line:#f0cd78;--bad:#c42d2d;--bad-bg:#fdecec;--info:#2357c2;
--r:16px;--head:Poppins,ui-rounded,-apple-system,"Segoe UI",system-ui,sans-serif;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--shadow:0 1px 2px rgba(18,19,26,.04),0 4px 14px rgba(18,19,26,.05)}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;color:var(--text);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif;min-height:100dvh;
background:radial-gradient(900px 420px at 92% -8%,rgba(111,242,162,.32),transparent 62%),radial-gradient(700px 360px at -10% 105%,rgba(111,242,162,.16),transparent 60%),radial-gradient(rgba(18,19,26,.09) 1px,transparent 1.3px) 0 0/22px 22px,var(--bg);background-attachment:fixed}
a{color:var(--info);text-underline-offset:2px}h1,h2,h3{margin:0;line-height:1.25;font-family:var(--head);font-weight:700;letter-spacing:-.01em}h2{font-size:18px}h3{font-size:16px}
.wrap{max-width:980px;margin:0 auto;padding:0 16px}
.bar{position:sticky;top:0;z-index:20;background:rgba(247,245,240,.86);backdrop-filter:saturate(1.3) blur(12px);-webkit-backdrop-filter:saturate(1.3) blur(12px);border-bottom:1px solid var(--line)}
.bar-in{display:flex;align-items:center;justify-content:space-between;gap:12px;height:64px}
.brand{display:flex;align-items:center;gap:8px;color:var(--ink);text-decoration:none;font:700 28px/1 var(--head);letter-spacing:-.03em}
.logo{width:48px;height:43px;flex:none;display:block}.logo rect{fill:none}
.brand small{font:600 11px/1 var(--mono);letter-spacing:.08em;color:var(--muted);text-transform:uppercase;border:1px solid var(--line2);border-radius:6px;padding:4px 6px;margin-left:4px;background:var(--s1)}
.chip{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;border:1px solid var(--line2);border-radius:999px;padding:5px 11px;color:var(--muted);white-space:nowrap;background:var(--s1)}
.chip.ok{color:var(--ok);border-color:#a9e8c2;background:var(--ok-bg)}.chip.bad{color:var(--bad);border-color:#f2b9b9;background:var(--bad-bg)}
.chip.warn{color:var(--warn);border-color:var(--warn-line);background:var(--warn-bg)}.chip.info{color:var(--info);border-color:#bccdf0;background:#eef3fd}
.chip svg{width:14px;height:14px}
.tabs{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none}.tabs::-webkit-scrollbar{display:none}
.tab{appearance:none;background:none;border:0;color:var(--muted);font-family:inherit;font-size:15px;font-weight:600;line-height:1;padding:14px 12px 12px;border-bottom:3px solid transparent;cursor:pointer;white-space:nowrap;min-height:44px}
.tab[aria-selected=true]{color:var(--ink);border-bottom-color:var(--ink)}.tab:hover{color:var(--ink)}
.tab .n{display:inline-block;min-width:18px;margin-left:6px;padding:1px 6px;border-radius:999px;background:var(--bad);color:#fff;font-size:11px;line-height:16px}
main{padding:20px 0 120px}section[hidden]{display:none}
.stack>*+*{margin-top:16px}
.card{background:var(--s1);border:1px solid var(--line);border-radius:var(--r);padding:18px;box-shadow:var(--shadow)}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
.eyebrow{font:600 12px/1 var(--mono);letter-spacing:.1em;text-transform:uppercase;color:var(--muted)}
.muted{color:var(--muted)}.small{font-size:13px}.mono{font-family:var(--mono);font-size:13px;word-break:break-all}
.hero{padding:22px;display:grid;grid-template-columns:1fr 168px;gap:8px 20px;align-items:center;border-color:var(--line2)}
.hero-art svg{width:168px;height:auto;display:block}
.display{font:700 46px/1.05 var(--head);letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.meter{height:12px;border-radius:999px;background:var(--s3);overflow:hidden;margin-top:18px;border:1px solid var(--line)}.meter i{display:block;height:100%;border-radius:999px;background:var(--mint);box-shadow:inset 0 0 0 1px rgba(18,19,26,.12);transition:width .3s ease-out}
.meter.thin{height:7px;margin-top:8px}.meter.full i{background:#f08585}
.legend{display:flex;justify-content:space-between;gap:8px;margin-top:8px;font-size:14px;color:var(--muted);font-variant-numeric:tabular-nums}.legend b{color:var(--text);font-weight:650}
.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}
button,.btn{appearance:none;font-family:inherit;font-size:15px;font-weight:600;line-height:1.1;border-radius:12px;border:1px solid transparent;padding:0 16px;min-height:44px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;transition:background .15s,border-color .15s,opacity .15s,transform .08s,box-shadow .08s;text-decoration:none;touch-action:manipulation;white-space:nowrap;color:var(--text)}
button svg,.btn svg{width:17px;height:17px;flex:none}
.pri{background:var(--mint);color:var(--on-pri);border:2px solid var(--ink);box-shadow:0 3px 0 var(--ink)}.pri:hover{background:#86f5b2}.pri:active:not(:disabled){transform:translateY(2px);box-shadow:0 1px 0 var(--ink)}
.ghost{background:var(--s1);color:var(--text);border-color:var(--line2)}.ghost:hover{background:var(--s2);border-color:#c6bdac}
.danger{background:var(--s1);color:var(--bad);border-color:#efb5b5}.danger:hover{background:var(--bad-bg)}
.icon{min-height:36px;min-width:36px;padding:0 8px;background:transparent;border-color:transparent;color:var(--muted)}.icon:hover{color:var(--ink);background:var(--s2)}
.sm{min-height:38px;padding:0 12px;font-size:14px}
button:disabled{opacity:.45;cursor:not-allowed}
:focus-visible{outline:3px solid rgba(35,87,194,.45);outline-offset:2px}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.tile{background:var(--s1);border:1px solid var(--line);border-radius:14px;padding:14px;box-shadow:var(--shadow)}
.tile .k{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--muted)}.tile .k svg{width:16px;height:16px}
.tile .v{margin-top:6px;font-weight:650;display:flex;align-items:center;gap:8px}.tile .s{font-size:13px;color:var(--muted);margin:2px 0 0 16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dot{width:8px;height:8px;border-radius:50%;background:var(--faint);flex:none}.dot.ok{background:#22c06d;box-shadow:0 0 0 3px rgba(34,192,109,.18)}.dot.bad{background:var(--bad);box-shadow:0 0 0 3px rgba(196,45,45,.15)}.dot.warn{background:#e0a020}
.list>*+*{border-top:1px solid var(--line)}
.row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0}.row:first-child{padding-top:0}.row:last-child{padding-bottom:0}
.who{display:flex;align-items:center;gap:12px;min-width:0}.who>div{min-width:0}
.avatar{width:40px;height:40px;border-radius:12px;background:var(--mint);border:2px solid var(--ink);display:grid;place-items:center;font:700 17px/1 var(--head);color:var(--ink);flex:none;text-transform:uppercase}.avatar svg{width:18px;height:18px}
.grid2{display:grid;gap:16px}@media(min-width:840px){.grid2{grid-template-columns:1fr 1fr}}
.agent .tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}
.limits{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:10px;margin:16px 0}
.limit{background:var(--s2);border:1px solid var(--line);border-radius:12px;padding:10px 12px}.limit span{display:block;font-size:12px;color:var(--muted)}.limit b{font-variant-numeric:tabular-nums;font-weight:650}
.ladder{display:grid;gap:6px;margin:16px 0 0}
.tier{display:grid;grid-template-columns:minmax(96px,auto) 1fr;gap:12px;align-items:center;padding:9px 12px;border:1px solid var(--line);border-left:4px solid var(--faint);border-radius:12px;background:var(--s2);font-size:14px}
.tier .amt{font-weight:650;font-variant-numeric:tabular-nums;white-space:nowrap}.tier .small{line-height:1.35}
.tier.alone{border-left-color:#22c06d}.tier.countdown{border-left-color:#e0a020}.tier.hold{border-left-color:var(--ink)}.tier.refused{border-left-color:var(--bad)}.tier.refused .amt,.tier.refused b{color:var(--bad)}
.next{margin-top:12px;padding:10px 12px;border-radius:12px;background:var(--warn-bg);border:1px solid var(--warn-line);font-size:14px}
.guide summary{cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;gap:12px}.guide summary::-webkit-details-marker{display:none}
.guide summary .chev{transition:transform .2s;font-size:18px;color:var(--muted)}.guide[open] summary .chev{transform:rotate(90deg)}
.guide ol{margin:14px 0 0;padding:0;list-style:none;counter-reset:s;display:grid;gap:12px}
.guide li{counter-increment:s;display:grid;grid-template-columns:28px 1fr;gap:10px;font-size:14px}.guide li::before{content:counter(s);width:26px;height:26px;border-radius:50%;background:var(--mint);border:2px solid var(--ink);display:grid;place-items:center;font:700 13px/1 var(--head);color:var(--ink)}
.guide li b{display:block}.guide .where{font-size:11px;font-weight:650;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin-left:6px}
.guide code,.next code{font-family:var(--mono);font-size:12.5px;background:var(--s1);border:1px solid var(--line);border-radius:6px;padding:1px 5px;word-break:break-all}
.kv{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;font-size:14px}.kv dt{color:var(--muted)}.kv dd{margin:0;min-width:0}
.addr{display:inline-flex;align-items:center;gap:4px;font-family:var(--mono);font-size:13px;color:var(--text)}.addr a{color:inherit}
.payee{display:flex;justify-content:space-between;gap:10px;padding:8px 0;font-size:14px}.payee+.payee{border-top:1px dashed var(--line2)}
.agent.removed{opacity:.6}.agent.removed .avatar{background:var(--bad-bg);color:var(--bad);border-color:var(--bad)}
.foot{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px;padding-top:14px;border-top:1px solid var(--line)}
.empty{text-align:center;padding:28px 12px;color:var(--muted)}
.feed .item{display:flex;gap:12px;padding:12px 0}.feed .item+.item{border-top:1px solid var(--line)}.feed .ic{width:32px;height:32px;border-radius:10px;background:var(--ok-bg);color:var(--ok);display:grid;place-items:center;flex:none}.feed .ic svg{width:16px;height:16px}
.feed .alert .ic{background:var(--bad-bg);color:var(--bad)}.feed .alert b{color:var(--bad)}
.banner{border-radius:var(--r);padding:16px 18px;display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:16px;box-shadow:var(--shadow)}
.banner.hold{background:var(--warn-bg);border:1px solid var(--warn-line)}.banner.bad{background:var(--bad-bg);border:1px solid #f2b9b9}
.banner .code{font:700 26px/1 var(--mono);letter-spacing:.12em;color:var(--ink);background:var(--s1);border:2px solid var(--ink);padding:10px 14px;border-radius:12px}
.pulse{width:12px;height:12px;border-radius:50%;background:#e0a020;animation:p 1.4s ease-out infinite;flex:none}@keyframes p{0%{box-shadow:0 0 0 0 rgba(224,160,32,.55)}100%{box-shadow:0 0 0 14px rgba(224,160,32,0)}}
.draftbar{position:fixed;left:0;right:0;bottom:0;z-index:30;padding:12px 0 calc(12px + env(safe-area-inset-bottom));background:rgba(255,255,255,.96);border-top:2px solid var(--warn-line);backdrop-filter:blur(10px);box-shadow:0 -6px 20px rgba(18,19,26,.06)}
.draftbar .wrap{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
dialog{border:1px solid var(--line2);border-radius:20px;background:var(--s1);color:var(--text);padding:0;width:min(560px,calc(100vw - 24px));max-height:calc(100dvh - 24px);box-shadow:0 24px 60px rgba(18,19,26,.22)}
dialog::backdrop{background:rgba(18,19,26,.42)}
.dlg-h{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:18px 20px;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--s1);z-index:1}
.dlg-b{padding:20px}.dlg-f{display:flex;justify-content:flex-end;gap:10px;padding:16px 20px;border-top:1px solid var(--line);position:sticky;bottom:0;background:var(--s1)}
label{display:block;font-size:14px;font-weight:600;margin:0 0 6px}
.field{margin-bottom:16px}.field .help{font-size:13px;color:var(--muted);margin-top:6px}.field .err{font-size:13px;color:var(--bad);margin-top:6px}
input,select,textarea{width:100%;font:inherit;font-size:16px;color:var(--text);background:var(--s1);border:1px solid var(--line2);border-radius:12px;padding:11px 12px;min-height:44px}
input:focus,select:focus,textarea:focus{border-color:var(--ink);outline:none;box-shadow:0 0 0 3px rgba(111,242,162,.6)}
input[readonly]{background:var(--s2);color:var(--muted)}
input[aria-invalid=true]{border-color:var(--bad);box-shadow:0 0 0 3px rgba(196,45,45,.12)}textarea{font-family:var(--mono);font-size:14px;resize:vertical}
.cols{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:0 12px}
.seg{display:flex;background:var(--s2);border:1px solid var(--line);border-radius:12px;padding:3px;margin-bottom:16px}.seg button{flex:1;min-height:38px;background:none;color:var(--muted);border-radius:9px}.seg button[aria-pressed=true]{background:var(--s1);color:var(--ink);box-shadow:var(--shadow);border-color:var(--line2)}
.steps{margin:0 0 16px;padding-left:20px;color:var(--muted);font-size:14px}.steps li+li{margin-top:4px}
.payrow{display:grid;grid-template-columns:1fr 1.6fr auto;gap:8px;align-items:start;margin-bottom:8px}@media(max-width:520px){.payrow{grid-template-columns:1fr auto}.payrow .pa{grid-column:1/-1;grid-row:2}}
.change{display:flex;gap:10px;padding:10px 0;font-size:14px}.change+.change{border-top:1px solid var(--line)}
.secret{background:var(--warn-bg);border:1px dashed var(--warn-line);border-radius:12px;padding:12px;font:14px/1.5 var(--mono);word-break:break-all;user-select:all}
.big-code{font:700 36px/1 var(--mono);letter-spacing:.14em;color:var(--ink);text-align:center;padding:18px;background:var(--mint);border:2px solid var(--ink);box-shadow:0 3px 0 var(--ink);border-radius:14px;margin:14px 0}
#toast{position:fixed;left:50%;bottom:90px;transform:translateX(-50%);z-index:50;background:var(--ink);color:#fff;border-radius:12px;padding:10px 16px;font-size:14px;opacity:0;pointer-events:none;transition:opacity .2s;box-shadow:0 8px 24px rgba(18,19,26,.25)}#toast.on{opacity:1}
.note{font-size:14px;color:var(--muted)}.sub{color:var(--muted);font-size:14px}.code{font:700 22px var(--mono);letter-spacing:.1em;color:var(--ink)}
@media(max-width:640px){.hero{grid-template-columns:1fr}.hero-art{display:none}}
@media(max-width:520px){.tiles{grid-template-columns:1fr 1fr}.display{font-size:36px}.card{padding:16px}.hero{padding:18px}.brand{font-size:25px}.logo{width:42px;height:38px}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
)CSS";

const char STATUS_PAGE[] PROGMEM = R"HTML(<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#f7f5f0"><link rel="preload" href="/poppins.woff2" as="font" type="font/woff2" crossorigin><title>Boop</title><link rel="stylesheet" href="/style.css">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="330 200 640 570"%3E%3Crect x="330" y="200" width="640" height="570" rx="120" fill="#faf8f5"/%3E%3Cg stroke="#12131a" stroke-linecap="round" stroke-linejoin="round"%3E%3Cpath d="M428 445L366 590Q348 652 386 690Q455 745 622 745Q790 745 858 690Q896 652 878 590L816 445Z" fill="#12131a" stroke="none"/%3E%3Cpath d="M440 505L404 600Q396 640 430 656L815 656Q849 640 840 600L804 505Z" fill="#faf8f5" stroke="none"/%3E%3Cpath d="M430 660Q428 590 455 572Q480 560 520 572Q570 584 622 584Q674 584 724 572Q764 560 790 572Q816 590 815 660Z" fill="#12131a" stroke="none"/%3E%3Cpath d="M530 648Q534 618 558 618Q582 618 586 648M668 648Q672 618 696 618Q720 618 724 648" fill="none" stroke="#faf8f5" stroke-width="11"/%3E%3Cellipse cx="623" cy="462" rx="203" ry="92" fill="#faf8f5" stroke-width="24"/%3E%3Cellipse cx="623" cy="459" rx="172" ry="76" fill="#6ff2a2" stroke-width="10"/%3E%3Cpath d="M561 460L606 496L694 424" fill="none" stroke-width="22"/%3E%3Cpath d="M770 246L748 312M878 300L822 356M926 402L862 418" fill="none" stroke-width="24"/%3E%3C/g%3E%3C/svg%3E"></head><body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<symbol id="i-key" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3M16 7l3 3M14 9l2 2"/></symbol>
<symbol id="i-wifi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 8.8a15 15 0 0 1 20 0M5 12.6a10 10 0 0 1 14 0M8.5 16.4a5 5 0 0 1 7 0"/><circle cx="12" cy="20" r="1" fill="currentColor"/></symbol>
<symbol id="i-link" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></symbol>
<symbol id="i-eye" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></symbol>
<symbol id="i-laptop" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="4" width="16" height="11" rx="2"/><path d="M2 19h20"/></symbol>
<symbol id="i-alert" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3 2 20h20L12 3z"/><path d="M12 10v4M12 17h.01"/></symbol>
<symbol id="i-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></symbol>
<symbol id="i-plus" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></symbol>
<symbol id="i-copy" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></symbol>
<symbol id="i-out" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></symbol>
<symbol id="i-edit" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/></symbol>
<symbol id="i-trash" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></symbol>
<symbol id="i-lock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></symbol>
<symbol id="i-usb" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v15M9 6l3-3 3 3M7 11v3l5 3 5-3v-3"/><circle cx="12" cy="20" r="1.5"/></symbol>
<symbol id="i-chain" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="8" width="8" height="8" rx="2"/><rect x="13" y="8" width="8" height="8" rx="2"/><path d="M11 12h2"/></symbol>
<symbol id="i-x" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></symbol>
<symbol id="i-pause" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M9 5v14M15 5v14"/></symbol>
<symbol id="i-play" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M7 4.5v15l12-7.5z"/></symbol>
<symbol id="i-down" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 4v12M7 11l5 5 5-5M5 20h14"/></symbol>
</defs></svg>
<header class="bar"><div class="wrap bar-in">
<a class="brand" href="#overview" aria-label="Boop, overview">)HTML" BOOP_LOGO_SVG R"HTML(boop<small>testnet</small></a>
<span id="mode" class="chip">Connecting…</span></div>
<nav class="wrap tabs" role="tablist" aria-label="Sections">
<button class="tab" role="tab" id="t-overview" aria-controls="overview">Overview</button>
<button class="tab" role="tab" id="t-agents" aria-controls="agents">Agents</button>
<button class="tab" role="tab" id="t-activity" aria-controls="activity">Activity</button>
<button class="tab" role="tab" id="t-settings" aria-controls="settings">Settings</button></nav></header>
<div class="wrap" id="banner" aria-live="polite"></div>
<main class="wrap">
<section id="overview" role="tabpanel" aria-labelledby="t-overview" class="stack"></section>
<section id="agents" role="tabpanel" aria-labelledby="t-agents" class="stack" hidden></section>
<section id="activity" role="tabpanel" aria-labelledby="t-activity" class="stack" hidden></section>
<section id="settings" role="tabpanel" aria-labelledby="t-settings" class="stack" hidden></section>
</main>
<div id="draftbar"></div><dialog id="dlg"></dialog><div id="toast" role="status" aria-live="polite"></div>
<script>
'use strict';
const $=id=>document.getElementById(id);
function h(tag,attrs,...kids){const e=document.createElement(tag);if(attrs)for(const[k,v]of Object.entries(attrs)){if(v==null||v===false)continue;if(k==='class')e.className=v;else if(k.startsWith('on'))e[k]=v;else e.setAttribute(k,v===true?'':v)}
  for(const k of kids.flat()){if(k==null||k===false)continue;e.append(k instanceof Node?k:document.createTextNode(String(k)))}return e}
function ico(name){const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('aria-hidden','true');const u=document.createElementNS('http://www.w3.org/2000/svg','use');u.setAttribute('href','#i-'+name);s.append(u);return s}
const ccd=m=>{const n=Number(m)/1e6;return n.toLocaleString('en-US',{maximumFractionDigits:6})+' CCD'};
const num=m=>String(Number(m)/1e6);
const micro=v=>{const t=String(v).trim();if(!/^\d+(\.\d{1,6})?$/.test(t))return null;const[w,f='']=t.split('.');return Number(w)*1e6+Number((f+'000000').slice(0,6))};
const short=a=>a?a.slice(0,6)+'…'+a.slice(-4):'';

const ADDR=/^[1-9A-HJ-NP-Za-km-z]{48,52}$/,AGENT=/^[a-z0-9-]{1,16}$/,LABEL=/^[A-Za-z0-9 .-]{1,16}$/;
function dur(sec){sec=Math.max(0,Math.floor(sec));const d=Math.floor(sec/86400),hh=Math.floor(sec%86400/3600),mm=Math.floor(sec%3600/60);return d?d+'d '+hh+'h':hh?hh+'h '+String(mm).padStart(2,'0')+'m':mm+'m'}
const ago=(t,now)=>!t||!now?'':now-t<60?'just now':dur(now-t)+' ago';
const utc=t=>new Date(t*1000).toISOString().slice(11,16)+' UTC';
function toast(t){const e=$('toast');e.textContent=t;e.classList.add('on');clearTimeout(toast.t);toast.t=setTimeout(()=>e.classList.remove('on'),2600)}
function copy(text,what){const t=h('textarea',{readonly:true,style:'position:fixed;top:0;left:0;opacity:0'});t.value=text;document.body.append(t);t.select();let ok=false;try{ok=document.execCommand('copy')}catch(e){}t.remove();
  if(ok)toast((what||'Text')+' copied');else if(navigator.clipboard)navigator.clipboard.writeText(text).then(()=>toast((what||'Text')+' copied'),()=>toast('Select it and copy by hand'));else toast('Select it and copy by hand')}
const explorer=a=>'https://ccdexplorer.io/testnet/account/'+encodeURIComponent(a);
const txUrl=x=>'https://ccdexplorer.io/testnet/transaction/'+encodeURIComponent(x);
function addr(a,label){return h('span',{class:'addr'},h('a',{href:explorer(a),target:'_blank',rel:'noreferrer',title:a},label||short(a)),h('button',{class:'icon',type:'button','aria-label':'Copy address',onclick:()=>copy(a,'Address')},ico('copy')))}
async function post(path,body){try{const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});let j={};try{j=await r.json()}catch(e){}if(!r.ok&&!j.error)j.error='The device answered '+r.status;return j}catch(e){return{error:'The device is not reachable'}}}

let S=null,draft=null,sentEpoch=null,offline=false,setupAt=0,wasOffline=false,lastKey='';const bal={};
const tabs=['overview','agents','activity','settings'];
function tab(){const t=location.hash.slice(1);return tabs.includes(t)?t:'overview'}
function showTab(){const t=tab();for(const x of tabs){$(x).hidden=x!==t;$('t-'+x).setAttribute('aria-selected',x===t)}}
for(const x of tabs)$('t-'+x).onclick=()=>{location.hash=x};
window.onhashchange=()=>{showTab();window.scrollTo(0,0)};

// ---- balances, read by this browser from Concordium's public wallet-proxy
async function balance(a){try{const r=await fetch('https://wallet-proxy.testnet.concordium.com/v0/accBalance/'+encodeURIComponent(a));if(r.status===400||r.status===404)return'none';const j=await r.json();const b=j.finalizedBalance||j.currentBalance;return b?b.accountAmount:'none'}catch(e){return'error'}}
async function refreshBalances(){if(!S)return;const all=new Set([S.owner,...S.agents.map(a=>a.wallet),...S.wallets.map(w=>w.address)]);let changed=false;for(const a of all){const b=await balance(a);if(bal[a]!==b){bal[a]=b;changed=true}}if(changed)render()}
function balText(a){const b=bal[a];return b===undefined?'…':b==='none'?'no such account':b==='error'?'unavailable':ccd(b)}

// ---- who approves one payment of an agent, by its amount (the order the agent, the supervisor and the device apply)
function tiers(a){const A=Number(a.auto),C=Number(a.countdown),H=Number(a.hold),top=Math.max(A,C),t=[{k:'alone',to:A,title:'Pays alone',text:'From its own wallet. You are not asked.'}];
  if(C>A)t.push({k:'countdown',to:C,title:'Countdown',text:'Your owner account pays after a 15 s countdown on the device. Tap the button to stop it.'});
  if(H>top)t.push({k:'hold',to:H,title:'Hold',text:'Your owner account pays only if you hold the button.'});
  t.push({k:'refused',from:Math.max(top,H),title:'Refused',text:'Never paid, whatever you press.'});return t}
function ladder(a){return h('div',{class:'ladder'},tiers(a).map(t=>h('div',{class:'tier '+t.k},h('div',{class:'amt'},t.to!==undefined?'Up to '+ccd(t.to):'Over '+ccd(t.from)),h('div',null,h('b',null,t.title),h('div',{class:'small muted'},t.text)))))}
// What still stops an active agent from paying, as one hint (null when nothing does).
function nextStep(a){const b=bal[a.wallet];
  if(b==='none')return['Its wallet is not on testnet yet: create the account in Concordium Wallet.'];
  if(!Number(a.badge))return['Give it an identity badge from the laptop (step 2 above) and put its number in Edit. Sellers refuse an agent without one.'];
  if(b!==undefined&&b!=='error'&&Number(b)<Number(a.auto))return['Fund its wallet from the laptop: ',h('code',null,'npm run agent:topup -- supervisor BUNDLE.json '+a.id)];
  return null}

// ---- the draft: the whole next permission, edited here, applied by a hold on the device
function current(){return{budget:S.bundle?S.bundle.budget:0,agents:S.agents.map(a=>({id:a.id,wallet:a.wallet,badge:a.badge,day:a.day,hold:a.hold,countdown:a.countdown,auto:a.auto,topup:a.topup,payees:a.payees.map(p=>({label:p.label,address:p.address}))}))}}
function working(){return draft||current()}
function edit(){if(!draft)draft=current();return draft}
function changes(){if(!draft||!S)return[];const out=[],cur=current();if(draft.budget!==cur.budget)out.push({kind:'Budget',text:'Daily budget '+ccd(cur.budget)+' → '+ccd(draft.budget)});
  const names={auto:'pays alone up to',countdown:'countdown up to',hold:'hold up to',day:'most per day',topup:'wallet refilled to',badge:'badge'};
  for(const a of draft.agents){const o=cur.agents.find(x=>x.id===a.id);if(!o){out.push({kind:'New',text:'New agent '+a.id+' · wallet '+short(a.wallet)+' · '+a.payees.length+' payee'+(a.payees.length>1?'s':'')});continue}
    for(const k of Object.keys(names))if(String(o[k])!==String(a[k]))out.push({kind:'Changed',text:a.id+': '+names[k]+' '+(k==='badge'?o[k]+' → '+a[k]:ccd(o[k])+' → '+ccd(a[k]))});
    if(o.wallet!==a.wallet)out.push({kind:'Changed',text:a.id+': wallet '+short(o.wallet)+' → '+short(a.wallet)});
    const key=p=>p.address+'|'+p.label,os=new Set(o.payees.map(key)),ns=new Set(a.payees.map(key));
    for(const p of a.payees)if(!os.has(key(p)))out.push({kind:'Payee',text:a.id+': may pay '+p.label+' ('+short(p.address)+')'});
    for(const p of o.payees)if(!ns.has(key(p)))out.push({kind:'Payee',text:a.id+': no longer pays '+p.label})}
  for(const o of cur.agents)if(!draft.agents.find(a=>a.id===o.id))out.push({kind:'Removed',text:'Remove agent '+o.id});return out}

function agentErrors(a,budget,others){const e={},P=S.limits.payment,c=x=>Number(x);
  if(!AGENT.test(a.id))e.id='1 to 16 lowercase letters, digits or dashes';else if(others.some(o=>o.id===a.id))e.id='Another agent has this name';
  if(!ADDR.test(a.wallet))e.wallet='Paste a Concordium testnet address';else if(a.wallet===S.owner)e.wallet='The owner account cannot be an agent wallet';else if(others.some(o=>o.wallet===a.wallet))e.wallet='Another agent already uses this wallet';
  if(!(c(a.auto)>=1))e.auto='More than 0';else if(c(a.auto)>c(a.hold))e.auto='At most the hold limit';
  if(!(c(a.hold)>=1)||c(a.hold)>P)e.hold='More than 0 and at most '+ccd(P);
  if(c(a.countdown)>c(a.hold))e.countdown='At most the hold limit';
  if(c(a.day)<c(a.hold))e.day='At least the hold limit';else if(c(a.day)>budget)e.day='At most the daily budget ('+ccd(budget)+')';
  if(c(a.topup)<c(a.auto))e.topup='At least the alone limit';else if(c(a.topup)>c(a.day)||c(a.topup)>P)e.topup='At most the per-day limit and '+ccd(P);
  if(!a.payees.length)e.payees='Add at least one payee';
  const seen=new Set();a.payees.forEach((p,i)=>{if(!LABEL.test(p.label))e['pl'+i]='1 to 16 letters, digits, spaces, dots, dashes';
    if(!ADDR.test(p.address))e['pa'+i]='Paste a Concordium address';else if(p.address===S.owner||p.address===a.wallet)e['pa'+i]='Not the owner or the agent\'s own wallet';else if(seen.has(p.address))e['pa'+i]='Listed twice';seen.add(p.address)});return e}

// ---- rendering
function render(){if(!S)return;renderMode();renderBanner();renderOverview();renderAgents();renderActivity();renderSettings();renderDraftBar()}
function renderMode(){const m=$('mode');m.replaceChildren();if(offline){m.className='chip '+(setupAt?'warn':'bad');m.append(ico(setupAt?'wifi':'alert'),setupAt?'In Wi-Fi setup':'Device offline');return}
  if(S.wired){m.className='chip ok';m.append(ico('usb'),'Wired · editing on')}else{m.className='chip';m.append(ico('lock'),'Read-only')}}
function renderBanner(){const b=$('banner');b.replaceChildren();
  if(offline&&setupAt&&Date.now()-setupAt<11*60000)b.append(h('div',{class:'banner hold'},h('span',{class:'pulse'}),h('div',{style:'flex:1;min-width:220px'},h('b',null,'The device is in Wi-Fi setup.'),h('div',{class:'small muted'},'Join its hotspot from a phone (name and password on its screen) and open 192.168.4.1. To cancel, tap the device\'s button: it comes back to this network and this page reconnects.'))));
  else if(offline)b.append(h('div',{class:'banner bad'},ico('alert'),h('div',null,h('b',null,'The device is not reachable.'),h('div',{class:'small muted'},'Check it is powered and on this network. Retrying…'))));
  if(S.pendingCode)b.append(h('div',{class:'banner hold'},h('span',{class:'pulse'}),h('div',{style:'flex:1;min-width:220px'},h('b',null,(S.pendingRenewal?'Renewal for epoch '+S.pendingEpoch:'A new permission')+' is on the device'),
    h('div',{class:'small muted'},'Let every page show. Hold the button only if the last page says the same code. Tap to refuse.')),h('span',{class:'code'},S.pendingCode)));
  if(S.pendingKey)b.append(h('div',{class:'banner hold'},h('span',{class:'pulse'}),h('div',{style:'flex:1;min-width:220px'},h('b',null,(S.pendingKey.action==='show'?'Show the key of ':S.pendingKey.action==='import'?'Add the key of ':'Delete the key of ')+S.pendingKey.name+'?'),h('div',{class:'small muted'},'Hold only if you asked from this page and the device shows the code in your dialog. Otherwise tap to refuse.'))))}
function permState(){const b=S.bundle;if(!b)return{label:'None',cls:'bad',big:'No permission',sub:'Payments are blocked until one is active.'};
  if(!S.clock)return{label:'Active',cls:'info',big:'Epoch '+b.epoch,sub:'Waiting for the device\'s clock'};const left=b.expiresAt-S.clock;
  if(left<=0)return{label:'Expired',cls:'bad',big:'Expired',sub:'Epoch '+b.epoch+' ended '+ago(b.expiresAt,S.clock)+'. Payments are blocked until you renew.'};
  return{label:'Active',cls:'ok',big:dur(left),sub:'left · epoch '+b.epoch+' · ends '+utc(b.expiresAt)}}
function tile(icon,k,v,cls,sub){return h('div',{class:'tile'},h('div',{class:'k'},ico(icon),k),h('div',{class:'v'},h('span',{class:'dot '+(cls||'')}),v),sub?h('div',{class:'s',title:sub},sub):null)}
function renewButton(label){const b=h('button',{class:'pri',type:'button',onclick:review},ico('check'),label);b.disabled=!S.canRenew;return b}
function renderOverview(){const p=permState(),b=S.bundle,o=$('overview');
  const hero=h('div',{class:'hero-main'},h('div',{class:'card-head',style:'margin:0'},h('span',{class:'eyebrow'},'Today\'s permission'),h('span',{class:'chip '+p.cls},p.label)),
    h('div',{class:'display'},p.big),h('div',{class:'muted',style:'margin-top:6px'},p.sub));
  if(b){const pct=b.budget?Math.min(100,100*b.spent/b.budget):0;hero.append(h('div',{class:'meter'+(pct>=100?' full':'')},h('i',{style:'width:'+pct+'%'})),h('div',{class:'legend'},h('span',null,h('b',null,ccd(b.spent)),' spent by the owner account'),h('span',null,'of ',h('b',null,ccd(b.budget)))))}
  if(S.wired){const ch=changes().length;hero.append(h('div',{class:'actions'},renewButton(ch?'Review '+ch+' change'+(ch>1?'s':'')+' and renew':'Renew for 24 hours'),h('a',{class:'btn ghost',href:'#agents'},ico('edit'),'Edit agents and limits')));
    if(!S.canRenew&&S.renewNote)hero.append(h('p',{class:'note',style:'margin:10px 0 0'},S.renewNote))}
  else hero.append(h('p',{class:'note',style:'margin:16px 0 0'},'To renew or edit, plug the device into a computer on its USB port (not COM). Over Wi-Fi this page only shows.'));
  const w=S.wifi,wok=w!=='off'&&w!=='joining';
  const tiles=h('div',{class:'tiles'},tile('key','Device key',S.key?'Ready':'Missing',S.key?'ok':'bad'),tile('wifi','Wi-Fi',wok?'Connected':w==='joining'?'Joining…':'Not set',wok?'ok':'bad',wok?S.ssid:''),
    tile('chain','Chain watch',S.chain==='ok'?'Watching':S.chain,S.chain==='ok'?'ok':S.chain==='error'?'bad':'warn',S.seen+' seen'),tile('alert','Flagged',S.flagged?S.flagged+' unapproved':'Nothing',S.flagged?'bad':'ok'),
    tile('laptop','Laptop',S.wifi==='linked'?'Linked':'Not linked',S.wifi==='linked'?'ok':'',S.wifi==='linked'?'':'optional'));
  const list=h('div',{class:'list'},S.agents.map(a=>{const pct=a.day?Math.min(100,100*a.spent/a.day):0;return h('div',{class:'row'},h('div',{class:'who',style:'flex:1'},h('div',{class:'avatar'},a.id[0]),h('div',{style:'flex:1'},h('b',null,a.id),
    h('div',{class:'meter thin'+(pct>=100?' full':'')},h('i',{style:'width:'+pct+'%'})),h('div',{class:'small muted',style:'margin-top:4px'},ccd(a.spent)+' of '+ccd(a.day)+' today · wallet '+balText(a.wallet)))))}));
  const logo=document.querySelector('.brand .logo'),art=h('div',{class:'hero-art','aria-hidden':'true'},logo?logo.cloneNode(true):null);
  o.replaceChildren(h('div',{class:'card hero'},hero,art),vaultCard()||'',tiles,h('div',{class:'card'},h('div',{class:'card-head'},h('h2',null,'Agents'),h('a',{href:'#agents',class:'small'},'Manage')),S.agents.length?list:h('div',{class:'empty'},'No agents yet.')),publishCard()||'')}
function vaultCard(){const v=S.vault;if(!v)return null;const busy=v.state==='reading nonce'||v.state==='sending';
  const cls=busy?'warn':v.paused?'bad':'ok',label=busy?(v.running==='pause'?'Pausing…':v.running==='resume'?'Resuming…':v.running==='activate'?'Updating…':'Recalling…'):v.paused?'Paused':'Agents can pay';
  const url='https://ccdexplorer.io/testnet/instance/'+v.index+'/'+v.subindex;
  const c=h('div',{class:'card'},h('div',{class:'card-head'},h('h2',null,'Vault'),h('span',{class:'chip '+cls},label)),
    h('p',{class:'small muted',style:'margin:0'},v.paused?'Agents cannot pay from the vault, and the device refuses owner payments, until you resume here or with a long hold on the device.':'Agents pay small amounts from this contract, within today\'s permission. Only this device can pause, resume or recall it. A 3-second hold on the device pauses it too.'),
    h('div',{class:'small',style:'margin-top:8px'},'Contract ',h('a',{href:url,target:'_blank',rel:'noreferrer',class:'mono'},'<'+v.index+','+v.subindex+'>'),v.tx?h('span',null,' · last message ',h('a',{href:txUrl(v.tx),target:'_blank',rel:'noreferrer',class:'mono'},short(v.tx))):''),
    h('div',{class:'small muted',style:'margin-top:4px'},v.epoch?'Permission in the vault: epoch '+v.epoch+', sent by this device after its renewal.':'The device sends each renewal to the vault itself once it is on chain.'));
  if(v.state==='failed'&&v.error)c.append(h('p',{class:'small',style:'color:var(--bad)'},v.error));
  const ask=async(action,e)=>{e.currentTarget.disabled=true;const j=await post('/vault',{action});toast(j.error||'Hold the device\'s button to confirm, tap to cancel');poll()};
  const acts=h('div',{class:'actions'});
  if(!v.paused){const b=h('button',{class:'danger',type:'button',onclick:e=>ask('pause',e)},ico('pause'),'Pause agents');b.disabled=!v.canPause||busy;acts.append(b)}
  else{const b=h('button',{class:'pri',type:'button',onclick:e=>ask('resume',e)},ico('play'),'Resume agents');b.disabled=!v.canResume||busy;acts.append(b)}
  if(S.wired){const r=h('button',{class:'ghost',type:'button',onclick:e=>ask('recall',e)},ico('down'),'Recall all to owner');r.disabled=!v.canRecall||busy;acts.append(r)}
  if(S.wired&&v.canActivate&&!busy)acts.append(h('button',{class:'ghost',type:'button',onclick:async e=>{e.currentTarget.disabled=true;const j=await post('/vault',{action:'activate'});toast(j.error||'Sending today\'s permission to the vault');poll()}},'Send permission to vault'));
  c.append(acts);if(v.note&&!busy)c.append(h('p',{class:'note',style:'margin:8px 0 0'},v.note));return c}
function publishCard(){const p=S.publish;if(!p||!p.epoch||p.state==='none'||p.state==='laptop')return null;const cls=p.state==='on chain'?'ok':p.state==='failed'?'bad':'warn';
  const c=h('div',{class:'card'},h('div',{class:'card-head'},h('h2',null,'Renewal epoch '+p.epoch),h('span',{class:'chip '+cls},p.state)));
  if(p.tx)c.append(h('div',{class:'small'},'Commitment ',h('a',{href:txUrl(p.tx),target:'_blank',rel:'noreferrer',class:'mono'},short(p.tx)),' · published by the device from the owner account'));
  if(p.state==='failed')c.append(h('p',{class:'small',style:'color:var(--bad)'},p.error));
  if(p.retry&&S.wired)c.append(h('div',{class:'actions'},h('button',{class:'ghost sm',type:'button',onclick:async e=>{e.target.disabled=true;const j=await post('/publish');toast(j.error||'Publishing again')}},'Publish again ('+p.tries+' of 3 tries used)')));return c}

function agentCard(a,live,state){const keyOn=S.wallets.some(w=>w.address===a.wallet);
  const tags=h('div',{class:'tags'},state?h('span',{class:'chip '+(state==='Removed'?'bad':'warn')},state):null,keyOn?h('span',{class:'chip ok'},ico('key'),'Key on device'):h('span',{class:'chip'},'Key elsewhere'),
    Number(a.badge)?h('span',{class:'chip info'},'Badge #'+a.badge):h('span',{class:'chip bad',title:'Sellers check a CIS-8004 badge'},'No identity badge'));
  const lim=(k,v,hint)=>h('div',{class:'limit',title:hint},h('span',null,k),h('b',null,v));
  const c=h('div',{class:'card agent'+(state==='Removed'?' removed':'')},h('div',{class:'who'},h('div',{class:'avatar'},a.id[0]),h('div',null,h('h3',null,a.id),tags)),
    h('dl',{class:'kv',style:'margin:14px 0 0'},h('dt',null,'Wallet'),h('dd',null,addr(a.wallet)),h('dt',null,'Balance'),h('dd',null,balText(a.wallet))),
    h('div',{class:'eyebrow',style:'margin:16px 0 0'},'One payment of…'),ladder(a),
    h('div',{class:'limits'},lim('Most per day',ccd(a.day),'The most this agent may cost the owner account in 24 hours, wallet refills included'),lim('Wallet refilled to',ccd(a.topup),'A top-up from the laptop brings its wallet up to this balance, after a hold on the device')));
  const nx=!state&&live?nextStep(a):null;if(nx)c.append(h('div',{class:'next'},h('b',null,'Next: '),nx));
  if(live){const pct=a.day?Math.min(100,100*live.spent/a.day):0;c.append(h('div',{class:'small muted'},ccd(live.spent)+' of '+ccd(a.day)+' spent today'),h('div',{class:'meter thin'+(pct>=100?' full':'')},h('i',{style:'width:'+pct+'%'})))}
  c.append(h('div',{style:'margin-top:14px'},h('div',{class:'eyebrow',style:'margin-bottom:6px'},'May pay'),a.payees.map(p=>h('div',{class:'payee'},h('span',null,p.label),addr(p.address))),h('div',{class:'small muted',style:'margin-top:6px'},'Anyone else: the device shows the full address and asks for a hold, every time, up to '+ccd(a.hold)+'.')));
  if(S.wired){const f=h('div',{class:'foot'});
    if(state==='Removed')f.append(h('button',{class:'ghost sm',type:'button',onclick:()=>{const cur=current().agents.find(x=>x.id===a.id);edit().agents.push(cur);render()}},'Keep this agent'));
    else{f.append(h('button',{class:'ghost sm',type:'button',onclick:()=>agentDialog(a.id)},ico('edit'),'Edit'));
      if(keyOn)f.append(h('button',{class:'ghost sm',type:'button',onclick:()=>keyDialog(a.wallet,'show')},ico('eye'),'Show key'));
      f.append(h('button',{class:'danger sm',type:'button',style:'margin-left:auto',onclick:()=>{const d=edit();if(d.agents.length<=1){toast('Keep at least one agent');return}d.agents=d.agents.filter(x=>x.id!==a.id);render()}},ico('trash'),'Remove'))}
    c.append(f)}return c}
// The whole path from nothing to an agent that pays, in the order that needs one renewal.
let guideOpen=null;
function guideCard(){if(guideOpen===null)guideOpen=!S.wallets.length;const cmd=t=>h('code',null,t);
  const step=(title,where,...body)=>h('li',null,h('div',null,h('b',null,title,h('span',{class:'where'},where)),h('div',{class:'muted'},...body)));
  const d=h('details',{class:'card guide',ontoggle:()=>{guideOpen=d.open}},h('summary',null,h('div',null,h('h3',null,'How to add an agent'),h('div',{class:'small muted'},'Six steps, from a new wallet to an agent that pays.')),h('span',{class:'chev','aria-hidden':'true'},'›')),
    h('ol',null,
      step('Make its wallet','Concordium Wallet · this page','In Concordium Wallet on testnet, add an account for the agent and export its key. Then ',h('b',{style:'display:inline'},'Add wallet'),' below: the device keeps the key after a hold.'),
      step('Give it an identity','laptop',cmd('npm run agent:register'),' mints its CIS-8004 badge. Sellers refuse an agent without one. Note the badge number.'),
      step('Add it and set its limits','this page',h('b',{style:'display:inline'},'New agent'),': pick its wallet, enter the badge, choose how much it pays alone, with a countdown or with a hold, and who it may pay.'),
      step('Sign it on the device','device','Review and renew. The device shows every limit; hold its button to sign. Nothing changes before that.'),
      step('Fund its wallet','laptop · device',cmd('npm run agent:topup -- supervisor BUNDLE.json NAME'),' refills it up to its refill limit after a hold. BUNDLE.json is the signed permission (Settings → Permission file).'),
      step('Hand it the key and run it','laptop',h('b',{style:'display:inline'},'Show key'),' → Download .signkey into ',cmd('~/boop-secrets/'),', add the agent to ',cmd('config/testnet.json'),' (agents: wallet, keyFile, badge), then connect it to Claude Code with ',cmd('npm run agent:mcp -- BUNDLE.json NAME'),' or try one purchase with ',cmd('npm run agent:buy -- BUNDLE.json NAME'),'.')),
    S.wired?null:h('p',{class:'small muted',style:'margin:14px 0 0'},'Steps on this page need the device plugged into a computer on its USB port.'));
  d.open=guideOpen;return d}
function renderAgents(){const w=working(),cur=current(),o=$('agents');
  const head=h('div',{class:'card-head',style:'margin:0'},h('div',null,h('h2',null,'Agents ',h('span',{class:'muted'},w.agents.length+' of '+S.limits.agents)),h('div',{class:'small muted'},'An agent is a program, such as Claude, that buys services for you. Small payments come from its own wallet; bigger ones from your owner account, only when the device says yes.')),
    S.wired?h('button',{class:'pri sm',type:'button',onclick:()=>agentDialog(null),disabled:w.agents.length>=S.limits.agents||!S.bundle},ico('plus'),'New agent'):null);
  const cards=w.agents.map(a=>{const o=cur.agents.find(x=>x.id===a.id);const changed=o&&JSON.stringify(o)!==JSON.stringify(a);return agentCard(a,S.agents.find(x=>x.id===a.id),!o?'New':changed?'Changed':null)});
  for(const o of cur.agents)if(draft&&!draft.agents.find(a=>a.id===o.id))cards.push(agentCard(o,null,'Removed'));
  const budget=h('div',{class:'card'},h('div',{class:'card-head',style:'margin:0'},h('div',null,h('h3',null,'Daily budget for all agents'),h('div',{class:'small muted'},'What the owner account may spend in total per permission (24 hours).')),
    h('div',{style:'display:flex;align-items:center;gap:8px'},h('b',{style:'font-size:20px;white-space:nowrap'},ccd(w.budget)),S.wired&&S.bundle?h('button',{class:'icon',type:'button','aria-label':'Edit the daily budget',onclick:budgetDialog},ico('edit')):null)));
  const used=new Set(w.agents.map(a=>a.wallet));
  const wl=h('div',{class:'card'},h('div',{class:'card-head'},h('div',null,h('h3',null,'Wallet keys on this device ',h('span',{class:'muted'},S.wallets.length+' of '+S.limits.wallets)),h('div',{class:'small muted'},'Agent wallet keys the device keeps for you. Showing or deleting one needs a hold on the device.')),
    S.wired?h('button',{class:'ghost sm',type:'button',onclick:importDialog,disabled:S.wallets.length>=S.limits.wallets},ico('plus'),'Add wallet'):null),
    S.wallets.length?h('div',{class:'list'},S.wallets.map(x=>{const agent=w.agents.find(a=>a.wallet===x.address);return h('div',{class:'row'},h('div',{class:'who'},h('div',{class:'avatar'},ico('key')),h('div',null,h('b',null,x.name),h('div',{class:'small muted'},addr(x.address),' · ',balText(x.address),' · ',agent?'used by '+agent.id:'not used yet'))),
      S.wired?h('div',{style:'display:flex;gap:4px'},h('button',{class:'icon',type:'button','aria-label':'Show the key of '+x.name,onclick:()=>keyDialog(x.address,'show')},ico('eye')),h('button',{class:'icon',type:'button','aria-label':'Delete the key of '+x.name,onclick:()=>keyDialog(x.address,'delete')},ico('trash'))):null)})):
    h('div',{class:'empty'},'No wallet keys on the device yet.',S.wired?h('div',{class:'small',style:'margin-top:6px'},'Create the agent\'s account in Concordium Wallet, export its key, then add it here.'):null));
  o.replaceChildren(h('div',{class:'card'},head),guideCard(),budget,h('div',{class:'grid2'},cards),wl)}
function renderActivity(){const o=$('activity'),alerts=S.notices.filter(n=>n.alert).length;const t=$('t-activity');t.replaceChildren('Activity');if(S.flagged)t.append(h('span',{class:'n'},S.flagged));
  const feed=S.notices.length?h('div',{class:'feed'},S.notices.slice().reverse().map(n=>h('div',{class:'item'+(n.alert?' alert':'')},h('div',{class:'ic'},ico(n.alert?'alert':'chain')),h('div',null,h('b',null,n.title),h('div',{class:'small'},n.line1+' · '+n.line2),h('div',{class:'small muted'},ago(n.time,S.clock)))))):
    h('div',{class:'empty'},S.chain==='off'?'The device is not online yet.':'Nothing new since the device started watching.');
  const recs=S.records.length?h('div',{class:'feed'},S.records.slice().reverse().map(r=>h('div',{class:'item'},h('div',{class:'ic'},ico(r.state==='approved'?'check':'x')),h('div',null,h('b',null,r.state+' · '+ccd(r.amount)),h('div',{class:'small muted'},(r.funding?'Top-up of ':'For ')+r.agent+(r.nonce?' · nonce '+r.nonce:'')))))):h('div',{class:'empty'},'No decisions this epoch.');
  o.replaceChildren(h('div',{class:'card'},h('div',{class:'card-head'},h('h2',null,'Seen on chain'),alerts?h('span',{class:'chip bad'},ico('alert'),alerts+' alert'+(alerts>1?'s':'')):h('span',{class:'chip ok'},ico('check'),'All approved')),h('p',{class:'small muted',style:'margin:-4px 0 8px'},'Payments from your agents\' wallets and the owner account, read by the device itself.'),feed),
    h('div',{class:'card'},h('div',{class:'card-head'},h('h2',null,'Decisions on the device')),recs))}
function renderSettings(){const o=$('settings'),w=S.wifi,wok=w!=='off'&&w!=='joining';
  const wifi=h('div',{class:'card'},h('div',{class:'card-head'},h('h2',null,'Wi-Fi'),h('span',{class:'chip '+(wok?'ok':'bad')},wok?'Connected':'Not connected')),h('dl',{class:'kv'},h('dt',null,'Network'),h('dd',null,S.ssid||'—'),h('dt',null,'Laptop link'),h('dd',null,w==='linked'?'Linked':'Not linked (optional)')));
  if(S.wired)wifi.append(h('div',{class:'foot'},h('button',{class:'ghost sm',type:'button',onclick:wifiDialog},ico('wifi'),'Change Wi-Fi network')));
  const dev=h('div',{class:'card'},h('div',{class:'card-head'},h('h2',null,'Device')),h('dl',{class:'kv'},h('dt',null,'Owner account'),h('dd',null,addr(S.owner)),h('dt',null,'Owner balance'),h('dd',null,balText(S.owner)),h('dt',null,'Device key'),h('dd',{class:'mono'},S.deviceKey),
    h('dt',null,'Signs as'),h('dd',null,'credential 0, key 1 of the owner account'),h('dt',null,'Last signed nonce'),h('dd',null,S.lastSignedNonce),h('dt',null,'Display'),h('dd',null,S.display?'OK':'Missing: signing blocked')));
  const file=h('div',{class:'card'},h('div',{class:'card-head'},h('h2',null,'Permission file')),S.bundleFile?h('p',{class:'small',style:'margin:0'},'Agents, sellers and the laptop fetch the signed permission and its proofs from ',h('a',{href:'/bundle.json',target:'_blank'},'/bundle.json'),'.'):h('p',{class:'small muted',style:'margin:0'},'Published here after the next renewal from this page.'));
  const trust=h('div',{class:'card'},h('div',{class:'card-head'},h('h2',null,'How this page is protected')),h('ul',{class:'steps',style:'margin:0'},h('li',null,'Over Wi-Fi it only shows. Changes need the device wired to a computer on its USB port.'),
    h('li',null,'Nothing here signs: every change waits for a hold on the device, which shows what it will sign.'),h('li',null,'Wallet keys stored here are not encrypted (the ESP32 is not a secure element): keep only capped testnet agent funds in them.'),h('li',null,'Balances come from Concordium\'s public wallet-proxy and are for information only.')));
  o.replaceChildren(wifi,dev,file,trust)}
function renderDraftBar(){const d=$('draftbar'),ch=changes();if(!S.wired||!ch.length){d.replaceChildren();return}
  d.replaceChildren(h('div',{class:'draftbar'},h('div',{class:'wrap'},h('div',null,h('b',null,ch.length+' change'+(ch.length>1?'s':'')+' not on the device yet'),h('div',{class:'small muted'},'They apply as a new 24-hour permission after a hold on the device.')),
    h('div',{style:'display:flex;gap:8px'},h('button',{class:'ghost sm',type:'button',onclick:()=>{draft=null;render()}},'Discard'),renewButton('Review and send')))))}

// ---- dialogs
const dlg=$('dlg');let onClose=null;dlg.addEventListener('close',()=>{const f=onClose;onClose=null;if(f)f()});
function open(title,body,foot,close){dlg.replaceChildren(h('div',{class:'dlg-h'},h('h2',null,title),h('button',{class:'icon',type:'button','aria-label':'Close',onclick:()=>dlg.close()},ico('x'))),h('div',{class:'dlg-b'},body),foot?h('div',{class:'dlg-f'},foot):'');onClose=close||null;if(!dlg.open)dlg.showModal()}
function fieldEl(lbl,input,help,id){input.id=input.id||id;return h('div',{class:'field'},h('label',{for:input.id},lbl),input,help?h('div',{class:'help'},help):null,h('div',{class:'err',id:input.id+'-e'}))}
function showErrors(root,errs){for(const e of root.querySelectorAll('.err'))e.textContent='';for(const i of root.querySelectorAll('[aria-invalid]'))i.removeAttribute('aria-invalid');let first=null;
  for(const[k,v]of Object.entries(errs)){const i=root.querySelector('#f-'+k);const e=root.querySelector('#f-'+k+'-e');if(e)e.textContent=v;if(i){i.setAttribute('aria-invalid','true');first=first||i}}if(first)first.focus();return!first&&!Object.keys(errs).length}
function wifiDialog(){const body=h('div',null,h('p',{class:'note',style:'margin:0 0 12px'},'The device leaves '+(S.ssid||'this network')+' and opens its own setup hotspot. This page goes offline until it is back.'),
    h('ol',{class:'steps'},h('li',null,'On a phone, join the hotspot named on the device\'s screen, with the password shown there.'),h('li',null,'Open 192.168.4.1, pick the new network and send it.'),h('li',null,'Hold the device\'s button if it shows the same code and network name.')),
    h('p',{class:'note',style:'margin:0'},h('b',null,'Changed your mind? '),'Tap the device\'s button, or press Stop setup on the hotspot page: the device goes back to '+(S.ssid||'its saved network')+'. Setup also closes by itself after 10 minutes.'));
  const go=h('button',{class:'pri',type:'button'},ico('wifi'),'Open setup hotspot');go.onclick=async()=>{go.disabled=true;const j=await post('/wifi-setup');if(j.error){go.disabled=false;toast(j.error);return}setupAt=Date.now();dlg.close();render()};
  open('Change Wi-Fi network',body,[h('button',{class:'ghost',type:'button',onclick:()=>dlg.close()},'Cancel'),go])}
function budgetDialog(){const w=working(),i=h('input',{id:'f-budget',inputmode:'decimal',value:num(w.budget)});const b=h('div',null,fieldEl('Daily budget (CCD)',i,'Most the owner account may spend for all agents together in one permission. At most '+ccd(S.limits.budget)+'.'));
  open('Daily budget',b,[h('button',{class:'ghost',type:'button',onclick:()=>dlg.close()},'Cancel'),h('button',{class:'pri',type:'button',onclick:()=>{const v=micro(i.value);if(v===null||v<1||v>S.limits.budget){showErrors(b,{budget:'A number above 0, at most '+num(S.limits.budget)});return}edit().budget=v;dlg.close();render()}},'Apply')])}
function agentDialog(id){const w=working(),src=id?w.agents.find(a=>a.id===id):null,others=w.agents.filter(a=>a.id!==id);
  const free=S.wallets.filter(x=>!w.agents.some(a=>a.wallet===x.address)||(src&&src.wallet===x.address));
  const a=src?JSON.parse(JSON.stringify(src)):{id:'',wallet:free[0]?free[0].address:'',badge:0,auto:50000,countdown:100000,hold:300000,day:500000,topup:100000,payees:current().agents[0]?JSON.parse(JSON.stringify(current().agents[0].payees)):[]};
  const name=h('input',{id:'f-id',value:a.id,autocomplete:'off',spellcheck:'false',autocapitalize:'none',maxlength:16});if(src)name.readOnly=true;
  const sel=h('select',{id:'f-wsel'},free.map(x=>h('option',{value:x.address},x.name+' · '+short(x.address))),h('option',{value:''},'Paste an address instead'));
  const wal=h('input',{id:'f-wallet',value:a.wallet,autocomplete:'off',spellcheck:'false',placeholder:'4abc…'});const walInfo=h('div',{class:'help'});
  const syncSel=()=>{const m=free.find(x=>x.address===wal.value);sel.value=m?m.address:'';wal.parentElement.hidden=!!m};
  const check=async()=>{if(!ADDR.test(wal.value)){walInfo.textContent='';return}walInfo.textContent='Checking the account…';const b=await balance(wal.value);walInfo.textContent=b==='none'?'No such account on testnet':b==='error'?'Could not check the account':'Account found · balance '+ccd(b)};
  sel.onchange=()=>{if(sel.value)wal.value=sel.value;else wal.value='';syncSel();check();if(!sel.value)wal.focus()};wal.onchange=()=>{syncSel();check()};
  const badge=h('input',{id:'f-badge',inputmode:'numeric',value:String(a.badge||'')});
  const n=(k,lbl,help)=>{const i=h('input',{id:'f-'+k,inputmode:'decimal',value:num(a[k])});return fieldEl(lbl,i,help)};
  const pay=h('div'),preview=h('div',{style:'margin:-4px 0 4px'});const addBtn=h('button',{class:'ghost sm',type:'button'},ico('plus'),'Add payee');
  const drawPay=()=>{pay.replaceChildren(...a.payees.map((p,i)=>{const l=h('input',{id:'f-pl'+i,value:p.label,maxlength:16,placeholder:'Name','aria-label':'Payee '+(i+1)+' name'}),ad=h('input',{id:'f-pa'+i,value:p.address,placeholder:'Address','aria-label':'Payee '+(i+1)+' address',spellcheck:'false',autocomplete:'off'});
    l.oninput=()=>{p.label=l.value};ad.oninput=()=>{p.address=ad.value.trim()};return h('div',null,h('div',{class:'payrow'},h('div',null,l,h('div',{class:'err',id:'f-pl'+i+'-e'})),h('div',{class:'pa'},ad,h('div',{class:'err',id:'f-pa'+i+'-e'})),
      h('button',{class:'icon',type:'button','aria-label':'Remove payee '+(i+1),onclick:()=>{a.payees.splice(i,1);drawPay()}},ico('trash'))))}),h('div',{class:'err',id:'f-payees-e'}));addBtn.disabled=a.payees.length>=S.limits.payees};
  addBtn.onclick=()=>{a.payees.push({label:'',address:''});drawPay()};drawPay();
  const body=h('div',null,fieldEl('Name',name,src?'The name identifies the agent in the permission and cannot change.':'Lowercase letters, digits and dashes, up to 16. The agent uses this name.'),
    h('div',{class:'field'},h('label',{for:'f-wsel'},'Wallet'),free.length?sel:null,h('div',{style:free.length?'margin-top:8px':''},wal),walInfo,h('div',{class:'err',id:'f-wallet-e'}),
      free.length?null:h('div',{class:'help'},'Tip: add the wallet\'s key on the device first (Agents → Add wallet), then pick it here.')),
    fieldEl('Identity badge (optional)',badge,'Its CIS-8004 token id. Sellers check it; register one from the laptop with npm run agent:register.'),
    h('div',{class:'eyebrow',style:'margin:8px 0 4px'},'One payment, in CCD'),h('p',{class:'small muted',style:'margin:0 0 12px'},'Each limit picks who approves a payment up to that amount. Anything above the hold limit is refused.'),
    h('div',{class:'cols'},n('auto','Pays alone up to','From its own wallet; you are not asked'),n('countdown','Countdown up to','Owner account pays unless you tap within 15 s. 0 = off'),n('hold','Hold up to','Owner account pays only after you hold. At most '+ccd(S.limits.payment))),preview,
    h('div',{class:'eyebrow',style:'margin:16px 0 12px'},'Per day, in CCD'),h('div',{class:'cols'},n('day','Most per day','All it may cost the owner account, refills included'),n('topup','Wallet refilled to','A top-up brings its wallet up to this')),
    h('div',{class:'eyebrow',style:'margin:8px 0 12px'},'May pay (up to '+S.limits.payees+')'),pay,addBtn);
  const drawPreview=()=>{const v={};for(const k of['auto','countdown','hold']){v[k]=micro(body.querySelector('#f-'+k).value);if(v[k]===null){preview.replaceChildren();return}}preview.replaceChildren(ladder(v))};
  body.addEventListener('input',e=>{if(/^f-(auto|countdown|hold)$/.test(e.target.id))drawPreview()});drawPreview();
  open(src?'Edit '+src.id:'New agent',body,[h('button',{class:'ghost',type:'button',onclick:()=>dlg.close()},'Cancel'),h('button',{class:'pri',type:'button',onclick:()=>{if(!dlg.open)return;
    a.id=name.value.trim();a.wallet=wal.value.trim();a.badge=badge.value.trim()===''?0:Number(badge.value.trim());const errs={};
    if(!/^\d*$/.test(badge.value.trim()))errs.badge='A whole number';
    for(const k of['auto','countdown','hold','day','topup']){const v=micro(body.querySelector('#f-'+k).value);if(v===null)errs[k]='A number like 0.05';else a[k]=v}
    const d=working();Object.assign(errs,Object.keys(errs).length?{}:agentErrors(a,d.budget,others));if(!showErrors(body,errs))return;
    const dd=edit();if(src)dd.agents=dd.agents.map(x=>x.id===src.id?a:x);else dd.agents.push(a);dlg.close();render();toast(src?'Saved in the draft':'Added to the draft')}},src?'Save':'Add agent')]);
  syncSel();if(a.wallet)check()}
function importDialog(){let mode='file',parsed=null;const nm=h('input',{id:'f-name',maxlength:16,autocomplete:'off',placeholder:'e.g. shopper wallet'});
  const fileIn=h('input',{id:'f-file',type:'file',accept:'.export,.json,application/json'}),fileInfo=h('div',{class:'help'});
  const ad=h('input',{id:'f-address',autocomplete:'off',spellcheck:'false'}),key=h('input',{id:'f-key',type:'password',autocomplete:'off',spellcheck:'false'});
  fileIn.onchange=async()=>{parsed=null;fileInfo.textContent='';const f=fileIn.files[0];if(!f)return;try{const j=JSON.parse(await f.text()),v=j.value||j;if(j.environment&&j.environment!=='testnet')throw new Error('This file is for '+j.environment+', not testnet');
    const k=v.accountKeys.keys['0'].keys['0'];if(!ADDR.test(v.address)||!/^[0-9a-f]{64}$/i.test(k.signKey))throw new Error('No address and key found in this file');if(v.address===S.owner)throw new Error('That is the owner account: its key never goes on the device');
    parsed={address:v.address,key:k.signKey,verifyKey:k.verifyKey||''};fileInfo.textContent='Found account '+short(v.address)+(v.accountKeys.threshold>1||v.accountKeys.keys['0'].threshold>1?' · it needs more than one key to sign: the agent cannot pay alone':'');if(!nm.value)nm.value=v.address.slice(0,6)}catch(e){fileInfo.textContent=e.message||'Not a Concordium Wallet export file'}};
  const pf=h('div',null,h('ol',{class:'steps'},h('li',null,'In Concordium Wallet, on testnet, add a new account for the agent.'),h('li',null,'Open that account\'s settings and export its private key.'),h('li',null,'Choose the downloaded file here.')),fieldEl('Wallet export file',fileIn,null),fileInfo);
  const pk=h('div',null,fieldEl('Account address',ad,null),fieldEl('Private key (64 hex characters)',key,'Credential 0, key 0 of that account.'));pk.hidden=true;
  const seg=h('div',{class:'seg',role:'group','aria-label':'How to add the key'},h('button',{type:'button','aria-pressed':'true',onclick:e=>{mode='file';sw(e)}},'From a wallet file'),h('button',{type:'button','aria-pressed':'false',onclick:e=>{mode='paste';sw(e)}},'Paste a key'));
  function sw(e){for(const b of seg.children)b.setAttribute('aria-pressed',b===e.currentTarget);pf.hidden=mode!=='file';pk.hidden=mode!=='paste'}
  const body=h('div',null,h('p',{class:'note',style:'margin:0 0 16px'},'Concordium accounts come from an identity in Concordium Wallet, so the agent\'s account is created there. The device saves its key after a hold and hands it out only after another.'),seg,fieldEl('Name on the device',nm,null),pf,pk);
  const save=h('button',{class:'pri',type:'button'},'Save on device');save.onclick=async()=>{const errs={};const name=nm.value.trim();if(!LABEL.test(name))errs.name='1 to 16 letters, digits, spaces, dots or dashes';
    let payload;if(mode==='file'){if(!parsed)errs.file='Choose a wallet export file';else payload={address:parsed.address,key:parsed.key,verifyKey:parsed.verifyKey}}
    else{if(!ADDR.test(ad.value.trim()))errs.address='Paste a Concordium address';if(!/^[0-9a-fA-F]{64}$/.test(key.value.trim()))errs.key='64 hexadecimal characters';payload={address:ad.value.trim(),key:key.value.trim()}}
    if(!showErrors(body,errs))return;save.disabled=true;const j=await post('/keys/import',Object.assign({name},payload));payload=null;key.value='';parsed=null;save.disabled=false;
    if(j.error){showErrors(body,{name:j.error});return}
    const status=h('p',{class:'note',style:'text-align:center'},'Waiting for a hold on the device…');save.remove();
    body.replaceChildren(h('p',{class:'note',style:'margin:0;text-align:center'},'The device shows the wallet\'s name, its address and this code. Hold its button if they match; tap to refuse.'),h('div',{class:'big-code'},j.code),status);
    const t0=Date.now();while(dlg.open&&Date.now()-t0<75000){await new Promise(r=>setTimeout(r,1000));const r=await post('/keys/take',{token:j.token});if(r.state==='waiting')continue;
      if(r.state==='done'){dlg.close();toast('Wallet saved on the device');poll();return}status.textContent=r.state==='refused'?(r.error||'Refused on the device, or it timed out.'):r.error||'Something went wrong.';return}
    if(dlg.open)status.textContent='The device did not answer in time.'};
  open('Add a wallet',body,[h('button',{class:'ghost',type:'button',onclick:()=>dlg.close()},'Cancel'),save],()=>{key.value='';parsed=null})}
function keyDialog(address,action){const w=S.wallets.find(x=>x.address===address);if(!w)return;const show=action==='show';
  const body=h('div',null,h('p',{class:'note',style:'margin:0'},show?'The device will show this request with a code. Hold its button if the code matches, and the key appears here for one minute.':'This deletes the key from the device for good. The account and its funds stay; you need the key from Concordium Wallet to use it again.'),
    h('dl',{class:'kv',style:'margin:16px 0'},h('dt',null,'Wallet'),h('dd',null,w.name),h('dt',null,'Address'),h('dd',{class:'mono'},address)));
  const go=h('button',{class:show?'pri':'danger',type:'button'},show?ico('eye'):ico('trash'),show?'Ask the device':'Ask the device to delete');let stop=false,wipe=null;
  go.onclick=async()=>{go.disabled=true;const j=await post('/keys/request',{action,address});if(j.error){go.disabled=false;toast(j.error);return}
    const status=h('p',{class:'note',style:'text-align:center'},'Waiting for a hold on the device…');body.replaceChildren(h('p',{class:'note',style:'margin:0;text-align:center'},'The device shows this code. Hold its button if it matches; tap to refuse.'),h('div',{class:'big-code'},j.code),status);go.remove();
    const t0=Date.now();while(!stop&&Date.now()-t0<75000){await new Promise(r=>setTimeout(r,1000));const r=await post('/keys/take',{token:j.token});
      if(r.state==='waiting')continue;if(r.state==='shown'&&r.key){let key=r.key;const box=h('div',{class:'secret'},key);
        body.replaceChildren(h('p',{class:'note',style:'margin:0 0 10px'},'The private key of ',h('b',null,w.name),'. Give it only to that agent: whoever has it can spend the wallet\'s funds. It disappears in one minute.'),box,
          h('div',{class:'actions'},h('button',{class:'pri',type:'button',onclick:()=>copy(key,'Key')},ico('copy'),'Copy key'),h('button',{class:'ghost',type:'button',onclick:()=>{const u=URL.createObjectURL(new Blob([key+'\n'],{type:'text/plain'}));const a=h('a',{href:u,download:w.name.replace(/[^A-Za-z0-9-]/g,'-')+'.signkey'});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000)}},ico('down'),'Download .signkey')));
        wipe=()=>{key='';box.textContent='Hidden'};setTimeout(()=>{if(wipe){wipe();if(dlg.open)dlg.close()}},60000);return}
      if(r.state==='done'){dlg.close();toast('Key deleted from the device');poll();return}
      status.textContent=r.state==='refused'?'Refused on the device, or it timed out.':r.state==='expired'?'The minute passed. Ask again.':r.error||'Something went wrong.';return}
    if(!stop)status.textContent='The device did not answer in time.'};
  open(show?'Show key':'Delete key',body,[h('button',{class:'ghost',type:'button',onclick:()=>dlg.close()},'Close'),go],()=>{stop=true;if(wipe)wipe();wipe=null})}
function review(){const ch=changes(),d=working();
  const body=h('div',null,h('p',{class:'note',style:'margin:0 0 12px'},'A new permission for 24 hours from now. Spend counters start again at zero. The device pages through it and signs only after your hold; then it publishes the commitment from the owner account (a few test CCD in fees).'),
    ch.length?h('div',null,ch.map(c=>h('div',{class:'change'},h('span',{class:'chip '+(c.kind==='Removed'?'bad':c.kind==='New'?'ok':'warn')},c.kind),h('span',null,c.text)))):h('div',{class:'change'},h('span',{class:'chip'},'Same'),h('span',null,'Same agents, payees and limits as epoch '+(S.bundle?S.bundle.epoch:'')+'.')));
  const send=h('button',{class:'pri',type:'button'},ico('check'),'Send to the device');send.onclick=async()=>{send.disabled=true;
    const j=await post('/renew',{budget:d.budget,agents:d.agents.map(a=>({id:a.id,wallet:a.wallet,badge:Number(a.badge)||0,day:a.day,hold:a.hold,countdown:a.countdown,auto:a.auto,topup:a.topup,payees:a.payees}))});
    if(j.error){send.disabled=false;body.append(h('p',{class:'small',style:'color:var(--bad);margin:12px 0 0'},j.error));return}
    sentEpoch=j.epoch;dlg.close();toast('Sent. Check the device: about '+j.seconds+' s of pages, then Hold: '+j.code);poll()};
  open('Review the new permission',body,[h('button',{class:'ghost',type:'button',onclick:()=>dlg.close()},'Cancel'),send])}

// ---- polling
async function poll(){clearTimeout(poll.t);try{const r=await fetch('/status.json',{cache:'no-store'});S=await r.json();if(offline&&setupAt){setupAt=0;toast('The device is back on Wi-Fi')}offline=false;
  if(sentEpoch&&S.bundle&&S.bundle.epoch>=sentEpoch){draft=null;sentEpoch=null;toast('New permission active')}
  if(!S.wired&&dlg.open)dlg.close();const k=JSON.stringify(Object.assign({},S,{clock:Math.floor((S.clock||0)/60)}));if(k!==lastKey||offline!==wasOffline){lastKey=k;wasOffline=offline;render()}}catch(e){offline=true;if(S&&!wasOffline){wasOffline=true;render()}else{$('mode').className='chip bad';$('mode').textContent='Device offline'}}poll.t=setTimeout(poll,3000)}
showTab();poll().then(refreshBalances);setInterval(refreshBalances,30000);
</script></body></html>)HTML";
