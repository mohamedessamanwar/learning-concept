/* Excalidraw-style architecture diagrams: ```arch fences hold JSON, rendered with rough.js */
(function () {
  var CW = 270, CH = 124, NW = 140, NH = 70, PAD = 46;
  var FILL = { service:"#a5d8ff", client:"#d0bfff", db:"#b2f2bb", cache:"#ffc9c9", kafka:"#ffd8a8", queue:"#ffec99",
    s3:"#fcc2d7", worker:"#99e9f2", external:"#dee2e6", gateway:"#eebefa", lb:"#c5f6fa", doc:"#fff3bf" };
  function hash(s){var h=7;for(var i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))|0;return Math.abs(h)+1;}
  function css(n,f){var v=getComputedStyle(document.body).getPropertyValue(n).trim();return v||f;}
  var NS="http://www.w3.org/2000/svg";
  function el(n,a,p){var e=document.createElementNS(NS,n);for(var k in a)e.setAttribute(k,a[k]);if(p)p.appendChild(e);return e;}
  function text(p,lines,x,y,size,fill,anchor){
    var t=el("text",{x:x,y:y-(lines.length-1)*size*0.55,"text-anchor":anchor||"middle","font-size":size,fill:fill,
      "font-family":"Caveat,'Segoe Print','Comic Sans MS',cursive","font-weight":600},p);
    lines.forEach(function(l,i){var s=el("tspan",{x:x,dy:i?size*1.1:0},t);s.textContent=l;});return t;}
  function render(fig){
    var spec=JSON.parse(fig.dataset.spec); fig.querySelector(".arch-canvas").innerHTML="";
    var ink=css("--arch-ink","#1e1e1e"), soft=css("--arch-soft","#555"), bg=css("--arch-bg","#fff");
    var maxc=0,maxr=0,P={};
    spec.nodes.forEach(function(n){maxc=Math.max(maxc,n.col);maxr=Math.max(maxr,n.row);
      P[n.id]={n:n,x:PAD+NW/2+n.col*CW,y:PAD+NH/2+n.row*CH};});
    var W=PAD*2+NW+maxc*CW,H=PAD*2+NH+maxr*CH+10;
    var svg=el("svg",{viewBox:"0 0 "+W+" "+H,width:"100%",role:"img"});
    fig.querySelector(".arch-canvas").appendChild(svg);
    var rc=rough.svg(svg),o={roughness:1.3,strokeWidth:1.7,stroke:ink};
    function add(g,n){g.appendChild(n);return n;}
    // groups
    var gg=el("g",{},svg);
    (spec.groups||[]).forEach(function(g){
      var xs=g.nodes.map(function(i){return P[i].x;}),ys=g.nodes.map(function(i){return P[i].y;});
      var x0=Math.min.apply(0,xs)-NW/2-24,x1=Math.max.apply(0,xs)+NW/2+24,y0=Math.min.apply(0,ys)-NH/2-30,y1=Math.max.apply(0,ys)+NH/2+22;
      add(gg,rc.rectangle(x0,y0,x1-x0,y1-y0,{stroke:soft,strokeWidth:1.3,roughness:1.4,strokeLineDash:[9,7],seed:hash(g.label)}));
      text(gg,[g.label],x0+12,y0+17,15,soft,"start");});
    // edges
    var eg=el("g",{"class":"arch-edges"},svg),lg=document.createElementNS(NS,"g");
    (spec.edges||[]).forEach(function(e,i){
      var a=P[e[0]],b=P[e[1]],opt=e[3]||{},dx=b.x-a.x,dy=b.y-a.y,x1,y1,x2,y2;
      if(Math.abs(dx)*NH>=Math.abs(dy)*NW){var s=dx>=0?1:-1;x1=a.x+s*NW/2;y1=a.y;x2=b.x-s*NW/2;y2=b.y;}
      else{var t=dy>=0?1:-1;x1=a.x;y1=a.y+t*NH/2;x2=b.x;y2=b.y-t*NH/2;}
      var g=el("g",{"class":"arch-edge",style:"animation-delay:"+(i*0.14)+"s"+(opt.dashed?";":"")},eg);
      var lo={stroke:soft,strokeWidth:1.9,roughness:1.1,seed:i+3};if(opt.dashed){lo.strokeLineDash=[7,6];g.setAttribute("class","arch-edge dashed");}
      add(g,rc.line(x1,y1,x2,y2,lo));
      var ang=Math.atan2(y2-y1,x2-x1),L=13;
      [-0.5,0.5].forEach(function(d){add(g,rc.line(x2,y2,x2-L*Math.cos(ang+d),y2-L*Math.sin(ang+d),{stroke:soft,strokeWidth:1.9,roughness:0.6,seed:i+9}));});
      g.querySelectorAll("path").forEach(function(p){if(!opt.dashed)p.setAttribute("pathLength","1");});
      if(e[2]){var lines=String(e[2]).split("\n").reduce(function(acc,l){if(l.length<=17){acc.push(l);return acc;}var cur="";l.split(" ").forEach(function(w){if((cur+" "+w).trim().length>17&&cur){acc.push(cur);cur=w;}else cur=(cur+" "+w).trim();});if(cur)acc.push(cur);return acc;},[]),mx=(x1+x2)/2,my=(y1+y2)/2,w=Math.max.apply(0,lines.map(function(l){return l.length;}))*6.6+12;
        var r=el("rect",{x:mx-w/2,y:my-11-(lines.length-1)*8,width:w,height:20+(lines.length-1)*16,rx:4,fill:bg,opacity:.92},lg);
        text(lg,lines,mx,my+5,15,ink);}
    });
    // nodes
    var ng=el("g",{},svg);
    spec.nodes.forEach(function(n){
      var p=P[n.id],x=p.x-NW/2,y=p.y-NH/2,w=NW,h=NH,cx=p.x,cy=p.y,t=n.type||"service";
      var f={fill:FILL[t]||FILL.service,fillStyle:"hachure",hachureGap:6,fillWeight:1.1,seed:hash(n.id)};
      var op=Object.assign({},o,f),ty=cy,g=el("g",{"class":"arch-node"},ng);
      if(t==="db"){add(g,rc.path("M"+x+" "+(y+10)+" v"+(h-20)+" a"+w/2+" 10 0 0 0 "+w+" 0 v"+(-(h-20)),op));add(g,rc.ellipse(cx,y+10,w,20,op));ty=cy+10;}
      else if(t==="kafka"){add(g,rc.rectangle(x,y,w,h,op));[16,26,36].forEach(function(d,i){add(g,rc.line(x+12,y+d-4,x+w-12,y+d-4,{stroke:ink,strokeWidth:1.4,roughness:.8,seed:i+1}));});ty=cy+18;}
      else if(t==="queue"){add(g,rc.rectangle(x,y,w,h,op));for(var i=0;i<5;i++)add(g,rc.rectangle(x+12+i*25,y+8,18,14,{stroke:ink,strokeWidth:1.2,roughness:.8,seed:i+1}));ty=cy+14;}
      else if(t==="s3"){add(g,rc.polygon([[x+10,y+14],[x+w-10,y+14],[x+w-24,y+h],[x+24,y+h]],op));add(g,rc.ellipse(cx,y+14,w-20,18,op));ty=cy+10;}
      else if(t==="cache"){add(g,rc.rectangle(x,y,w,h,op));add(g,rc.polygon([[x+14,y+7],[x+24,y+7],[x+19,y+17],[x+27,y+17],[x+13,y+33],[x+17,y+21],[x+10,y+21]],{fill:"#ffd43b",fillStyle:"solid",stroke:ink,strokeWidth:1.2,roughness:.6,seed:2}));}
      else if(t==="client"){add(g,rc.rectangle(x,y,w,h-10,op));add(g,rc.line(cx,y+h-10,cx,y+h,{stroke:ink,strokeWidth:1.6,roughness:.6}));add(g,rc.line(cx-16,y+h,cx+16,y+h,{stroke:ink,strokeWidth:1.6,roughness:.6}));ty=cy-5;}
      else if(t==="gateway"){add(g,rc.polygon([[x+18,y],[x+w-18,y],[x+w,cy],[x+w-18,y+h],[x+18,y+h],[x,cy]],op));}
      else if(t==="lb"||t==="external"){add(g,rc.ellipse(cx,cy,w,h,op));}
      else if(t==="doc"){add(g,rc.polygon([[x,y],[x+w-18,y],[x+w,y+18],[x+w,y+h],[x,y+h]],op));}
      else if(t==="worker"){add(g,rc.rectangle(x+7,y-6,w,h,Object.assign({},op,{fillStyle:"solid",fill:bg})));add(g,rc.rectangle(x,y,w,h,op));}
      else add(g,rc.rectangle(x,y,w,h,op));
      text(g,String(n.label).split("\n"),cx,ty+5,18,"#1e1e1e");
    });
    svg.appendChild(lg);
    var cap=fig.querySelector("figcaption");if(cap)cap.textContent=spec.title||"";
  }
  function mount(){
    document.querySelectorAll("pre.arch").forEach(function(pre){
      var code=pre.textContent,fig=document.createElement("figure");fig.className="arch";fig.dataset.spec=code;
      fig.innerHTML='<button class="arch-x" title="Expand">⤢</button><div class="arch-canvas"></div><figcaption></figcaption>';fig.querySelector(".arch-x").onclick=function(){var m=document.createElement("div");m.className="arch-modal";var c=fig.cloneNode(true);c.querySelector(".arch-x").remove();m.appendChild(c);m.onclick=function(){m.remove();};document.body.appendChild(m);c.classList.add("in");};pre.replaceWith(fig);
      try{render(fig);}catch(e){fig.textContent="arch diagram error: "+e.message;return;}
      if("IntersectionObserver" in window){var io=new IntersectionObserver(function(es){es.forEach(function(en){if(en.isIntersecting){fig.classList.add("in");io.disconnect();}});},{threshold:.25});io.observe(fig);}else fig.classList.add("in");
    });
  }
  function rerender(){document.querySelectorAll("figure.arch").forEach(function(f){try{render(f);}catch(e){}});}
  new MutationObserver(function(){setTimeout(rerender,50);}).observe(document.body,{attributes:true,attributeFilter:["data-md-color-scheme"]});
  if(window.document$)document$.subscribe(mount);else document.addEventListener("DOMContentLoaded",mount);
})();
