// Inject after the first native pageview has been accepted. Both queued and later incumbent
// calls use the same native custom-event function, privacy checks and revenue validation.
// IMPORT-009 uses this to prove recovered definitions against unchanged Plausible instrumentation.
export const incumbentCompatibility=String.raw`if(c.incumbentCompatibility){
 const previous=window.plausible, pending=[...((previous&&previous.q)||[])];
 const invoke=(name,options={})=>{const result=call(name,{...options,props:{...incumbentProperties(name),...incumbentNames(options.props)},...(options.revenue?{revenue:{...options.revenue,amount:Number(options.revenue.amount)}}:{})});if(typeof options.callback==='function')Promise.resolve(result).then(()=>options.callback()).catch(()=>{});return result};
 // While both products run side by side, Plausible's own script hears every call too, whichever loads first. One that loads
 // later replays the queue. The page's callback runs once, after Vane's count.
 const forOther=(name,options)=>{if(!options||typeof options!=='object')return [name,options];const {callback,...rest}=options;return [name,rest]};
 // A stub that holds calls keeps them in q until its script replays them. Plausible's script itself has none.
 let other=typeof previous==='function'&&(previous.l||!previous.q)?previous:null;
 const plausible=(name,options)=>{const args=forOther(name,options);if(other)try{other(...args)}catch{}else if(plausible.q.length<100)plausible.q.push(args);return invoke(name,options)};
 plausible.vane=true;plausible.q=other?[]:pending.map(args=>forOther(...args));plausible.o=previous&&previous.o;
 plausible.init=configureIncumbent;
 try{Object.defineProperty(window,'plausible',{configurable:true,enumerable:true,get:()=>plausible,set:next=>{if(typeof next==='function'&&next!==plausible){other=next;plausible.q=[]}}})}catch{window.plausible=plausible}
 window.fathom={...(window.fathom||{}),trackEvent:(name,options={})=>invoke(name,options._value===undefined?{}:{revenue:{amount:Number(options._value)/100,currency:c.currency||'USD'}}),trackPageview:()=>invoke('pageview')};
 const classed=element=>{let name='';const props={},revenue={};for(const token of element.classList){const money=token.match(/^plausible-revenue-(amount|currency)(?:=|--)(.+)$/);if(money)revenue[money[1]]=money[2];const match=token.match(/^plausible-event-([a-z0-9_-]+)(?:=|--)(.+)$/);if(match){const value=match[2].replace(/\+/g,' ');if(match[1]==='name')name=value;else props[match[1]]=value}}if(name)invoke(name,{props,...(revenue.amount&&revenue.currency?{revenue}:{})})};
 document.addEventListener('click',event=>{const element=event.target instanceof Element&&event.target.closest('[class*="plausible-event-name="] ,[class*="plausible-event-name--"]');if(element&&!(element instanceof HTMLFormElement))classed(element)},true);
 document.addEventListener('submit',event=>{if(event.target instanceof HTMLFormElement&&/(^|\s)plausible-event-name(?:=|--)/.test(event.target.className))classed(event.target)},true);
 for(const args of pending)await invoke(...args);
}`
