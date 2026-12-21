// The sign-in pages' backdrop: the app onboarding stage (app/Sources/OpenSkydive/OnboardingBackdrop.swift),
// a dark stage with a warm glow rising from the bottom edge drawn in "0" and "1" glyphs. The fragment
// shader is a WebGL port of app/Shaders/OnboardingASCII.metal (itself a port of React Bits GradientASCII,
// MIT, David Haz) with the same parameters, so the browser page and the app's first-run window match.
// Without WebGL the stage keeps a plain blurred glow, as the app does without its metallib.

const FRAGMENT = `precision highp float;
uniform vec2 S;uniform vec3 C;uniform vec3 R0,R1,R2,R3;uniform float D,P;uniform sampler2D A;
const float SCALE=1.0,SOFT=0.5,FLOW=1.0,VAR=10.0,CELL=22.0,DENS=0.8,OPAC=0.85,GRAD=0.9,GLOW=0.2,COUNT=3.0,CX=0.0;
float FLICK;
float h12(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 h22(vec2 p){vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy)*2.-1.;}
float nz(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.);
return .5+.5*mix(mix(dot(h22(i),f),dot(h22(i+vec2(1,0)),f-vec2(1,0)),u.x),mix(dot(h22(i+vec2(0,1)),f-vec2(0,1)),dot(h22(i+vec2(1,1)),f-vec2(1,1)),u.x),u.y);}
vec3 lab(vec3 c){float l=c.x+.3963377774*c.y+.2158037573*c.z,m=c.x-.1055613458*c.y-.0638541728*c.z,s=c.x-.0894841775*c.y-1.291485548*c.z;
l=l*l*l;m=m*m*m;s=s*s*s;return vec3(4.0767416621*l-3.3077115913*m+.2309699292*s,-1.2684380046*l+2.6097574011*m-.3413193965*s,-.0041960863*l-.7034186147*m+1.707614701*s);}
vec3 enc(vec3 c){c=clamp(c,0.,1.);return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));}
float rise(vec2 p,float asp,out float ord){float w=max(asp,.9);vec2 c=vec2(CX+.05*sin(C.x*.45)*w,-.7);
vec2 r=vec2(.82*w,.64*(1.+.04*sin(C.x*.8)));float d=length((p-c)/r);ord=clamp((d-.2)*1.3,0.,1.);
return clamp(pow(clamp(1.-d,0.,1.),mix(.6,1.15,SOFT))*1.35,0.,1.);}
vec4 tone(float t){float x=smoothstep(.3,1.,t)*3.;float i=min(floor(x),2.);vec3 a=i<.5?R0:i<1.5?R1:R2,b=i<.5?R1:i<1.5?R2:R3;
return vec4(mix(a,b,x-i),smoothstep(0.,.38,t));}
vec4 field(vec2 uv,out float rev){float asp=S.x/max(S.y,1.);vec2 p=(uv-.5)*vec2(asp,1.),q=p/SCALE,sd=vec2(VAR*3.17,VAR*1.91);
vec2 wp=vec2(nz(q*1.6+sd+vec2(0.,C.x*.3)),nz(q*1.6+sd.yx+vec2(4.3,-C.x*.24)))-.5;q+=wp*FLOW*.18;
float ord;float sh=rise(q,asp,ord);rev=clamp((C.z*1.45-ord)/.45,0.,1.);rev=rev*rev*(3.-2.*rev);
vec4 m=tone(clamp(sh*mix(.7,1.,rev),0.,1.));float a=m.a*rev;return vec4(enc(lab(m.rgb))*a,a);}
vec4 glyph(vec2 px,float over){vec2 cs=vec2(CELL*.6,CELL),off=(S-ceil(S/cs)*cs)/2.,co=(px-off)/cs,cell=floor(co),lo=co-cell;
vec2 uv=clamp(((cell+.5)*cs+off)/S,0.,1.);float rev;vec4 f=field(uv,rev);float v=dot(f.rgb,vec3(.2126,.7152,.0722));
float pick=h12(cell+VAR*7.31),lv=h12(cell*1.73+4.1+VAR),tick=floor(C.y*9.+lv*9.);
float wob=(h12(cell*2.31+tick*17.7)-.5)*FLICK*.4+(lv-.5)*.1,gt=clamp(pow(v,.75)+wob,0.,1.),idx=floor(gt*(COUNT-1.)+.5);
float dec=1.-rev;if(dec>.02){float fr=floor(C.y*20.);if(h12(cell*3.7+fr*5.3)<dec*1.25)idx=1.+floor(h12(cell+fr*1.37)*(COUNT-1.));}
float pr=step(pick,DENS*mix(1.,.3+gt*1.1,.55)),cut=smoothstep(.03,.1,v),cov=over;
if(cov<0.)cov=texture2D(A,vec2((idx+lo.x)/COUNT,1.-lo.y)).a;
float a=OPAC*pr*cut*cov*mix(1.,.35+.65*lv,.55);return vec4((f.rgb*.55+vec3(.03)*f.a)*a,.6*f.a*a);}
void main(){FLICK=D;vec2 px=gl_FragCoord.xy/P;float rev;
vec4 r=field(px/S,rev)*GRAD+glyph(px,-1.)+glyph(px,.25)*GLOW;r.a=clamp(r.a,0.,1.);r.rgb=clamp(r.rgb,0.,r.a);gl_FragColor=r;}`;

// Runs in the page. Ramp: the brand ring's flame, ember and peach out to a cream core, as OKLab.
const SCRIPT = `(()=>{const cv=document.getElementById("stage-glow"),gl=cv.getContext("webgl",{premultipliedAlpha:true,alpha:true});
if(!gl){document.body.classList.add("no-gl");return;}
const dpr=Math.min(2,window.devicePixelRatio||1),still=matchMedia("(prefers-reduced-motion: reduce)").matches;
const sh=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);return o;};
const pg=gl.createProgram();gl.attachShader(pg,sh(gl.VERTEX_SHADER,"attribute vec2 p;void main(){gl_Position=vec4(p,0,1);}"));
gl.attachShader(pg,sh(gl.FRAGMENT_SHADER,${JSON.stringify(FRAGMENT)}));gl.linkProgram(pg);
if(!gl.getProgramParameter(pg,gl.LINK_STATUS)){document.body.classList.add("no-gl");return;}gl.useProgram(pg);
gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
const ap=gl.getAttribLocation(pg,"p");gl.enableVertexAttribArray(ap);gl.vertexAttribPointer(ap,2,gl.FLOAT,false,0,0);
const at=document.createElement("canvas");at.width=360;at.height=200;const x=at.getContext("2d");x.fillStyle="#fff";
x.font="300 156px ui-monospace,SFMono-Regular,Menlo,monospace";x.textAlign="center";x.textBaseline="middle";
[" ","0","1"].forEach((c,i)=>x.fillText(c,i*120+60,106));
gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,at);
for(const[k,v]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);
const U=n=>gl.getUniformLocation(pg,n),lin=v=>v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4);
const ok=h=>{const r=lin((h>>16&255)/255),g=lin((h>>8&255)/255),b=lin((h&255)/255),l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b),
m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b),s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b);
return[.2104542553*l+.793617785*m-.0040720468*s,1.9779984951*l-2.428592205*m+.4505937099*s,.0259040371*l+.7827717662*m-.808675766*s];};
[0xfd3717,0xfd6c26,0xfdc799,0xfff3e6].forEach((h,i)=>gl.uniform3fv(U("R"+i),ok(h)));gl.uniform1f(U("D"),still?0:.2);gl.uniform1f(U("P"),dpr);
gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
const t0=performance.now();const draw=now=>{const w=cv.clientWidth,h=cv.clientHeight;
if(cv.width!==Math.round(w*dpr)||cv.height!==Math.round(h*dpr)){cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);}
gl.viewport(0,0,cv.width,cv.height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
const e=still?0:(now-t0)/1000;gl.uniform2f(U("S"),w,h);gl.uniform3f(U("C"),e*.45,e*.9,still?1:Math.min(1,e/2.4));
gl.drawArrays(gl.TRIANGLES,0,3);if(!still)requestAnimationFrame(draw);};
requestAnimationFrame(draw);if(still)addEventListener("resize",()=>requestAnimationFrame(draw));})();`;

/** The stage's CSS: a dark page, the glow canvas over the lower 60% of the window, under the content. */
export const BACKDROP_STYLE = `body{background:#0c0c0e}
#stage-glow{position:fixed;left:0;bottom:0;width:100vw;height:60vh;z-index:0;pointer-events:none}
.no-gl #stage-glow{background:radial-gradient(ellipse 60% 70% at 50% 110%,rgba(253,108,38,.45),transparent 70%);filter:blur(40px)}
main{position:relative;z-index:1}`;

/** The canvas and the script that draws it; goes first inside <body>. */
export const BACKDROP_HTML = `<canvas id="stage-glow" aria-hidden="true"></canvas><script>${SCRIPT}</script>`;
