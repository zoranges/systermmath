import * as T from '../assets/vendor/three.module.min.js';
import { createFish } from './fish.js';
import { fishCount, onProgressChange } from '../progress.js';

const get = id => document.getElementById(id);
const canvas = get('ocean');
let population = fishCount();
function updatePopulation(count) {
  population = count;
  canvas.dataset.fishCount = String(count);
  canvas.setAttribute('aria-label', '数海漫游，当前鱼群共 ' + count + ' 条鱼。');
}
updatePopulation(population);
onProgressChange(updatePopulation);
const depths = [240, 1280, 4060];
let target = 0, level = 0, currentDepth = depths[0], lit = false;
let yaw = 0, pitch = 0, distance = 0, viewX = 0, viewY = 0, viewZ = 0;
let seed = 38141;
const rand = () => ((seed = Math.imul(1664525,seed) + 1013904223 | 0) >>> 0) / 4294967296;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let renderer;
try {
  renderer = new T.WebGLRenderer({canvas, antialias:true, powerPreference:'high-performance'});
} catch {
  get('status').textContent = '当前浏览器无法启用 WebGL 2。请使用启用硬件加速的浏览器。';
  for (const button of document.querySelectorAll('button')) button.disabled = true;
}
if (renderer) start();

function start() {
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(49,1,.1,460);
  const time = {value:0}, water = {value:0}, lamp = {value:0};
  const eye = {value:camera.position}, beam = {value:new T.Vector3()};
  const shared = {time,water,lamp,eye,beam};
  const noise = `
    float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    float n(vec2 p){vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
    float fb(vec2 p){return n(p)*.53+n(p*2.07)*.26+n(p*4.17)*.13+n(p*8.1)*.08;}
  `;
  const worldVertex = `
    varying vec3 wp;
    void main(){wp=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}
  `;
  const waterColor = `
    vec3 oceanColor(vec3 d){
      vec3 sun=normalize(vec3(.36,.43,-.87));
      float angle=max(dot(d,sun),0.);
      float top=clamp(d.y+.24,0.,1.);
      vec3 col=mix(vec3(.008,.030,.057),vec3(.016,.195,.251),smoothstep(0.,.8,top));
      col+=vec3(.033,.19,.221)*pow(angle,10.)+vec3(.16,.46,.47)*pow(angle,65.);
      vec2 q=vec2(d.x,d.z)/max(.16,d.y+.36);
      float shaft=pow(max(0.,sin((d.x-(d.y-.42)*.25)*46.+d.y*6.+sin(time*.14))),3.);
      float bands=shaft*fb(q*11.+time*.026)+.33*fb(q*25.-time*.01);
      col+=vec3(.063,.24,.265)*bands*pow(angle,8.)*smoothstep(-.29,.46,d.y);
      float waves=pow(1.-abs(sin((fb(q*13.+time*.15)+d.y)*27.)),12.);
      col+=waves*vec3(.052,.152,.166)*smoothstep(.42,.77,d.y);
      col*=mix(1.,.105,water);
      return col+vec3(.019,.052,.072)*pow(max(dot(d,beam),0.),36.)*lamp;
    }
  `;
  const sky = new T.Mesh(new T.SphereGeometry(220,36,24),new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,uniforms:shared,vertexShader:worldVertex,
    fragmentShader:`
      uniform float time,water,lamp; uniform vec3 eye,beam; varying vec3 wp;
      ${noise}
      ${waterColor}
      void main(){
        vec3 d=normalize(wp-eye);
        gl_FragColor=vec4(oceanColor(d)+hash(gl_FragCoord.xy)*.009,1.);
      }`
  }));
  sky.renderOrder=-100;
  scene.add(sky);
  const terrainHeight=(x,z)=>-9.1+Math.sin(x*.24+z*.13)*1.52+Math.cos(z*.31)*.68
    +Math.sin(x*.73-z*.27)*.42+2.4*Math.exp(-((x-18)**2)/84)*Math.cos(z*.16);
  const ground=new T.PlaneGeometry(210,180,151,134);
  ground.rotateX(-Math.PI/2);
  ground.translate(0,0,-39);
  const v=ground.attributes.position;
  for(let i=0;i<v.count;i++)v.setY(i,terrainHeight(v.getX(i),v.getZ(i))+(rand()-.5)*.75);
  ground.computeVertexNormals();
  const rockMat=new T.ShaderMaterial({
    uniforms:shared,
    vertexShader:`varying vec3 wp;varying vec3 wn;
      void main(){wp=(modelMatrix*vec4(position,1.)).xyz;wn=normalize(mat3(modelMatrix)*normal);
      gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}`,
    fragmentShader:`
      uniform float water,time,lamp;uniform vec3 eye,beam; varying vec3 wp;varying vec3 wn;
      ${noise}
      ${waterColor}
      void main(){
        vec3 to=wp-eye;float dist=length(to); vec3 norm=normalize(wn);
        vec2 p=wp.xz+.7*wp.y;
        float coarse=fb(p*.29);float grit=fb(p*7.7);
        float sun=max(dot(norm,normalize(vec3(.27,.75,-.49))),.04);
        float rip=pow(1.-abs(sin(p.x*1.5+fb(p*.63+time*.05)*8.+p.y*.51)),13.);
        vec3 col=mix(vec3(.019,.050,.068),vec3(.10,.23,.25),coarse)*(.38+.52*grit)*(.45+.64*sun);
        col+=vec3(.015,.070,.075)*rip*sun*(1.-water);
        float cone=smoothstep(.91,.999,dot(normalize(to),beam))*lamp*exp(-dist*.038);
        col=col*(1.-.65*water)+vec3(.18,.39,.38)*cone*(.5+coarse);
        vec3 fog=oceanColor(normalize(to));
        float detail=exp(-dist*(.028+.024*water))*(1.-smoothstep(52.,95.,dist));
        gl_FragColor=vec4(mix(fog,col,detail)+hash(gl_FragCoord.xy)*.009,1.);
      }`
  });
  scene.add(new T.Mesh(ground,rockMat));
  const stone = new T.IcosahedronGeometry(1,2);
  const sp=stone.attributes.position;
  for(let i=0;i<sp.count;i++){
    const x=sp.getX(i),y=sp.getY(i),z=sp.getZ(i);
    const r=1+.13*Math.sin(x*14+y*11+z*8)+.085*Math.cos(y*22-z*3);
    sp.setXYZ(i,x*r,y*r,z*r);
  }
  stone.computeVertexNormals();
  const rockDummy=new T.Object3D();
  for(let i=0;i<83;i++){
    const x=(rand()-.5)*75,z=17-rand()*107,r=.5+rand()**2*4.4;
    const rock=new T.Mesh(stone,rockMat);
    rockDummy.rotation.set(rand()*.45,rand()*6.28,rand()*.3);
    rock.position.set(x,terrainHeight(x,z)-.1,z);
    rock.rotation.copy(rockDummy.rotation); rock.scale.set(r*1.45,r*(.28+rand()*.55),r);
    scene.add(rock);
  }

  function jelly(x,y,z,r) {
    const group=new T.Group();
    const shape=new T.SphereGeometry(1,68,36,0,Math.PI*2,0,Math.PI*.58);
    const baseVertex=`
      uniform float time; varying vec3 localP; varying vec3 normalV; varying vec3 wp;
      void main(){localP=position; vec3 p=position;float pulse=sin(time*1.19);
      p.xz*=1.+pulse*.055;p.y*=1.-pulse*.055;
      wp=(modelMatrix*vec4(p,1.)).xyz;normalV=normalize(mat3(modelMatrix)*normal);
      gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}
    `;
    const material=new T.ShaderMaterial({
      uniforms:{...shared, strength:{value:1}},side:T.DoubleSide,transparent:true,depthWrite:false,blending:T.AdditiveBlending,
      vertexShader:baseVertex,fragmentShader:`
        uniform float water,time,lamp,strength;uniform vec3 eye,beam; varying vec3 wp,localP,normalV;
        ${noise}
        void main(){
          float f=pow(1.-abs(dot(normalize(eye-wp),normalize(normalV))),2.1);
          float a=atan(localP.z,localP.x);
          float ribs=pow(.5+.5*sin(a*31.+sin(localP.y*13.)*1.35),10.);
          float rim=exp(-pow((localP.y+.237)*28.,2.));
          float grains=fb(vec2(a*8.,localP.y*11.));
          float veins=pow(max(0.,sin(a*16.+localP.y*6.)),16.)*.12;
          vec3 col=mix(vec3(.09,.38,.56),vec3(.39,.83,.92),f*.83+rim*.17);
          col=mix(col,vec3(.62,.31,.60),smoothstep(.16,.76,localP.y)*.31);
          float light=lamp*pow(max(dot(normalize(wp-eye),beam),0.),13.);
          float alpha=(.055+f*.48+rim*.72+ribs*.11+veins+grains*.09)*(1.+light*.3);
          gl_FragColor=vec4(col,alpha*.78*strength);
        }`
    });
    const bell=new T.Mesh(shape,material);
    bell.scale.set(r,r*.65,r);group.add(bell);
    const innerMaterial=material.clone();
    innerMaterial.uniforms={...shared,strength:{value:.36}};
    const inner=new T.Mesh(shape,innerMaterial);
    inner.rotation.y=.46;inner.position.y=-r*.09;inner.scale.set(r*.77,r*.44,r*.77);group.add(inner);

    const xyz=[], colors=[];
    const color=new T.Color();
    for(let k=0;k<45;k++){
      const a=k/45*Math.PI*2, long=r*(1.15+rand()*2.6), spread=(.62+rand()*.36)*r, wave=rand()*6.28;
      function point(t){
        const s=spread*(1-t*.59)+Math.sin(t*15+wave)*t*r*.26;
        return [s*Math.cos(a)+Math.sin(t*8+wave)*t*r*.35,-.14*r-t*long,
          s*Math.sin(a)+Math.sin(t*11+wave)*t*r*.36];
      }
      for(let j=0;j<52;j++){
        const t=j/52;
        xyz.push(...point(t),...point((j+1)/52));
        color.setRGB(.23*(1-t),.57*(1-t)**1.5,.67*(1-t)**1.3);
        colors.push(color.r,color.g,color.b,color.r,color.g,color.b);
      }
    }
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
    geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    group.add(new T.LineSegments(geo,new T.ShaderMaterial({
      uniforms:{time},transparent:true,depthWrite:false,blending:T.AdditiveBlending,
      vertexShader:`uniform float time;attribute vec3 color;varying vec3 tint;
        void main(){vec3 p=position;float sway=clamp(-p.y*.14,0.,1.);
          p.x+=sin(time*.75+p.y)*sway*.58;p.z+=cos(time*.51+p.y)*sway*.39;tint=color;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}`,
      fragmentShader:`varying vec3 tint;void main(){gl_FragColor=vec4(tint,.43);}`
    })));
    group.position.set(x,y,z);scene.add(group);
    return {group,x,y,z};
  }
  const jellies=[jelly(6.1,3.4,-9,2.9),jelly(12.6,5.8,-21,1.08),jelly(4.8,-1.3,-29,.93),
    jelly(-8.2,3,-30,1.05),jelly(15,-2.4,-12,.84),jelly(-1.4,10,-26,1.35)];

  const dustGeo=new T.BufferGeometry();
  const motes=Array.from({length:3150},()=>[(rand()-.5)*112,(rand()-.28)*46,20-rand()*147]).flat();
  dustGeo.setAttribute('position',new T.Float32BufferAttribute(motes,3));
  const dust=new T.Points(dustGeo,new T.ShaderMaterial({
    uniforms:shared,transparent:true,depthWrite:false,blending:T.AdditiveBlending,
    vertexShader:`uniform float time,water,lamp;uniform vec3 eye,beam; varying float brightness;
      void main(){vec3 p=position;p.x+=sin(time*.24+p.y)*1.2+time*.05;p.x=mod(p.x+56.,112.)-56.;
        p.y+=cos(time*.4+p.z)*.5;vec3 dir=p-eye;float d=length(dir);
        vec4 view=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*view;
        float lit=pow(max(dot(normalize(dir),beam),0.),25.)*lamp;
        brightness=exp(-d*.025)*(.4-.19*water+lit*.81);
        gl_PointSize=clamp(38./max(1.,-view.z),1.0,4.7);}`,
    fragmentShader:`varying float brightness;void main(){float r=length(gl_PointCoord-.5);
      gl_FragColor=vec4(.46,.78,.81,exp(-r*r*16.)*brightness);}`
  }));
  scene.add(dust);

  const swim = createFish(scene,shared,noise,waterColor);

  const stops = Array.from(document.querySelectorAll('[data-level]'));
  const dive = get('dive');
  const nextStop = () => (target + 1) % stops.length;
  function select(index) {
    target = index;
    const next = nextStop();
    dive.dataset.ascent = String(next === 0);
    dive.setAttribute('aria-label', (next === 0 ? '返回' : '下潜至') + stops[next].getAttribute('aria-label'));
    for (const button of stops) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.level) === index));
    }
  }
  stops.forEach(button => button.addEventListener('click', () => select(Number(button.dataset.level))));
  dive.addEventListener('click', () => select(nextStop()));
  function reset(){yaw=0;pitch=0;distance=0;}
  get('reset').addEventListener('click',reset);
  function toggleLamp(){lit=!lit;get('lamp').setAttribute('aria-pressed',String(lit));}
  get('lamp').addEventListener('click',toggleLamp);
  get('fullscreen').addEventListener('click',async()=>{
    try{if(document.fullscreenElement)await document.exitFullscreen();else await get('expedition').requestFullscreen();}
    catch{get('status').textContent='当前窗口不支持全屏。';}
  });
  document.addEventListener('fullscreenchange', () => {
    get('fullscreen').setAttribute('aria-pressed', String(Boolean(document.fullscreenElement)));
  });
  let drag=null;
  canvas.addEventListener('pointerdown',e=>{drag=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId);});
  canvas.addEventListener('pointermove',e=>{
    if(!drag)return;
    yaw=T.MathUtils.clamp(yaw-(e.clientX-drag[0])*.0036,-1.5,1.5);
    pitch=T.MathUtils.clamp(pitch+(e.clientY-drag[1])*.0036,-.75,.72);
    drag=[e.clientX,e.clientY];
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(event,()=>{drag=null;});
  canvas.addEventListener('wheel',e=>{distance=T.MathUtils.clamp(distance+Math.sign(e.deltaY)*1.3,-9,14);},{passive:true});
  addEventListener('keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.repeat)return;
    if(e.key.toLowerCase()==='l')toggleLamp();
    if(e.key.toLowerCase()==='r')reset();
    if(['1','2','3'].includes(e.key))select(Number(e.key)-1);
  });
  initSound();
  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio,w<650?1.35:1.7));
    renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(get('expedition'));
  resize();
  const depthMeter = get('depth');
  const depthMarker = get('depth-marker');
  let last=performance.now(), lastDepth=-1;
  renderer.setAnimationLoop(now=>{
    const dt=T.MathUtils.clamp((now-last)/1000,0,.25);last=now;
    time.value+=Math.min(.07,dt)*(reduceMotion?.20:1);
    const t=time.value, ease=1-Math.exp(-dt*2.25);
    level=T.MathUtils.lerp(level,target,ease);
    currentDepth=T.MathUtils.lerp(currentDepth,depths[target],ease);
    const rounded=Math.abs(currentDepth-depths[target])<1?depths[target]:Math.round(currentDepth);
    if(rounded!==lastDepth){
      depthMeter.setAttribute('aria-valuenow', String(rounded));
      const markerLevel = rounded === depths[target] ? target : level;
      depthMarker.style.left = (markerLevel / (depths.length - 1) * 100) + '%';
      lastDepth = rounded;
    }
    water.value=level*.43;lamp.value=T.MathUtils.lerp(lamp.value,Number(lit),ease*2);
    viewX=T.MathUtils.lerp(viewX,yaw,ease*3);viewY=T.MathUtils.lerp(viewY,pitch,ease*3);
    viewZ=T.MathUtils.lerp(viewZ,distance,ease*2);
    const narrow=camera.aspect<.8;
    camera.position.set(narrow?5.7:0,1.55-level*2.4+Math.sin(t*.61)*.15,19+viewZ-level*2.2);
    const heading=viewX+(narrow?.019:-.007), tilt=viewY-.10-level*.085;
    beam.value.set(Math.sin(heading)*Math.cos(tilt),Math.sin(tilt),-Math.cos(heading)*Math.cos(tilt));
    camera.lookAt(camera.position.clone().add(beam.value));
    for(const [i,j] of jellies.entries()){
      j.group.position.set(j.x+Math.sin(t*.31+i)*.7,j.y+Math.cos(t*.43+i)*.45-level*.47,j.z+Math.sin(t*.26+i)*.6);
      j.group.rotation.set(.12+Math.sin(t*.29+i)*.11,t*.057+i,.12+Math.cos(t*.29+i)*.15);
    }
    swim(t,level,camera.aspect,population);
    renderer.render(scene,camera);
  });
}

function initSound(){
  let audio=null;
  const control=get('sound');
  control.addEventListener('click',async()=>{
    try{
      if(!audio){
        audio=new AudioContext();
        const buffer=audio.createBuffer(1,audio.sampleRate*4,audio.sampleRate);
        const wave=buffer.getChannelData(0);
        let last=0;
        for(let i=0;i<wave.length;i++){
          last=.994*last+.006*(Math.random()*2-1);
          wave[i]=last*Math.min(1,i/2500,(wave.length-i)/2500);
        }
        const source=audio.createBufferSource(),filter=audio.createBiquadFilter(),gain=audio.createGain();
        source.buffer=buffer;source.loop=true;filter.frequency.value=240;gain.gain.value=.7;
        source.connect(filter).connect(gain).connect(audio.destination);source.start();
        await audio.resume();
      }else if(audio.state==='running')await audio.suspend();
      else await audio.resume();
      control.setAttribute('aria-pressed',String(audio.state==='running'));
    }catch{get('status').textContent='当前浏览器无法播放环境音。';}
  });
}
