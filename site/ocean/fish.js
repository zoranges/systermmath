import * as T from '../assets/vendor/three.module.min.js';
import atlas from './fish-profiles.js';
const atlasUrl = new URL('./fish-atlas.webp', import.meta.url).href;

// A station contains a few close swimmers and a more distant, coordinated shoal.
// Paths and lengths use scene units. Tail rates are radians per second.
const stations = [
  { focusX: 3.65, entry: -.13, height: -2.65, nearZ: 2.4, radius: 6.8, loopDepth: 5.3, rate: .108,
    length: 5.28, beat: 8.9, amplitude: .099, flex: [3.1, 5.8],
    companions: [[-3.8, 1.65, -4.8, .57, -.28], [3.2, 1.07, -7.5, .62, .16], [-.9, .16, -9.3, .47, -.81]] },
  { focusX: 3.0, entry: -.24, height: -5.35, nearZ: 3.7, radius: 5.1, loopDepth: 5.4, rate: .081,
    length: 3.9, beat: 7.0, amplitude: .102, flex: [2.7, 6.4],
    companions: [[-3.1, 1.35, -4.9, .55, -.45], [3.95, .85, -7.7, .65, .43], [1.8, 2.4, -11.2, .49, -.56]] },
  { focusX: 1.12, entry: -.36, height: -7.05, nearZ: 4.65, radius: 4.8, loopDepth: 2.9, rate: .058,
    length: 4.25, beat: 4.25, amplitude: .14, flex: [1.85, 8.3],
    companions: [[-5.7, -.3, -8.6, .69, 1.27]] }
];

function contourAt(knots, x, column) {
  let i = 0;
  while (i + 2 < knots.length && x > knots[i + 1][0]) i++;
  const a = knots[i], b = knots[i + 1];
  const prev = knots[Math.max(0, i - 1)], next = knots[Math.min(knots.length - 1, i + 2)];
  const span = b[0] - a[0];
  const t = T.MathUtils.clamp((x - a[0]) / span, 0, 1);
  const slopeA = (b[column] - prev[column]) / (b[0] - prev[0]);
  const slopeB = (next[column] - a[column]) / (next[0] - a[0]);
  const value = T.MathUtils.lerp(a[column], b[column], t*t*(3 - 2*t))
    + span*t*(1 - t)*((1 - t)*slopeA - t*slopeB);
  return T.MathUtils.clamp(value, Math.min(a[column], b[column]), Math.max(a[column], b[column]));
}

function fishGeometry(profile, detailed) {
  const [left, top, right, bottom] = profile.bounds;
  const length = right - left, axis = profile.axis;
  const [eyeX, eyeY, eyeRadius] = profile.eye;
  const positions = [], uvs = [], parts = [], indices = [];
  // Pixel coordinates on the photographic flank are also the UV coordinates on the volume.
  function vertex(x, y, z, tissue = 0, stroke = 0) {
    const index = positions.length / 3;
    positions.push(.5 - (x - left) / length, (axis - y) / length, z);
    uvs.push(x / atlas.width, 1 - (y + profile.offsetY) / atlas.height);
    parts.push(tissue, stroke);
    return index;
  }
  function flank(x, y, upper, lower) {
    const radius = Math.max(.05, (lower - upper) / 2);
    const height = (y - upper - radius) / radius;
    const shell = Math.sqrt(Math.max(0, 1 - height*height));
    const eyeDistance = ((x-eyeX)**2 + (y-eyeY)**2) / (eyeRadius*eyeRadius);
    return shell * (radius * profile.thickness / length
      + .28 * eyeRadius / length * Math.exp(-1.3 * eyeDistance));
  }
  const segments = detailed ? 80 : 16, ring = detailed ? 24 : 8;
  // Add rings at anatomical landmarks so the nose and narrow tail keep their contours at a distance.
  const landmarks = detailed ? profile.body : profile.body.filter((_,i) => i % 4 === 0);
  const sections = [...new Set([...landmarks.map(k => k[0]),
    ...Array.from({length: segments+1}, (_, i) => left + length * i / segments)])].sort((a,b) => a-b);
  for (let i = 0; i < sections.length; i++) {
    const x = sections[i], upper = contourAt(profile.body,x,1), lower = contourAt(profile.body,x,2);
    for (let j = 0; j < ring; j++) {
      const phi = j * Math.PI * 2 / ring;
      const y = (upper+lower)/2 - Math.cos(phi) * (lower-upper)/2;
      vertex(x, y, Math.sign(Math.sin(phi)) * flank(x,y,upper,lower));
      if (i === sections.length - 1) continue;
      const a = i*ring+j, b = i*ring+(j+1)%ring;
      indices.push(a, a+ring, b, b, a+ring, b+ring);
    }
  }
  // Dorsal, anal and caudal membranes run through the midline. The atlas preserves the fine rays.
  for (const upperFin of [true, false]) {
    const first = positions.length/3, spans = detailed ? 5 : 2;
    for (let i = 0; i < sections.length; i++) {
      const x = sections[i], root = contourAt(profile.body,x,upperFin ? 1 : 2);
      for (let j = 0; j <= spans; j++) {
        const t = j / spans;
        const y = T.MathUtils.lerp(root + (upperFin ? 1 : -1), upperFin ? top : bottom, t);
        vertex(x, y, .0025*Math.sin(t*Math.PI)*Math.sin((x-left)/length*17), 1);
        if (i === sections.length - 1 || j === spans) continue;
        const a = first+i*(spans+1)+j, b = a+spans+1;
        indices.push(a, b, a+1, a+1, b, b+1);
      }
    }
  }
  // Paired pectoral fins project out from the flank and articulate at their roots.
  if (detailed) {
    for (const side of [-1,1]) {
      const first = positions.length/3, spans = 6;
      for (const [i, ray] of profile.pectoral.entries()) {
        for (let j=0; j<=spans; j++) {
          const t = j/spans, x = T.MathUtils.lerp(ray[0],ray[2],t), y = T.MathUtils.lerp(ray[1],ray[3],t);
          const upper = contourAt(profile.body,x,1), lower = contourAt(profile.body,x,2);
          const z = flank(x,y,upper,lower) + .001 + .037*t + .009*Math.sin(Math.PI*t);
          vertex(x, y, side*z, .87, side*t);
          if (i === profile.pectoral.length-1 || j === spans) continue;
          const a = first+i*(spans+1)+j, b = a+spans+1;
          indices.push(a, b, a+1, a+1, b, b+1);
        }
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('fin', new T.Float32BufferAttribute(parts, 2));
  geometry.computeVertexNormals();
  return geometry;
}

function lightOrgans(profile) {
  // A low-resolution emission map lets each organ stay registered to its moving scale.
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(atlas.width / 2);
  canvas.height = Math.ceil(atlas.height / 2);
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / atlas.width, canvas.height / atlas.height);
  ctx.fillStyle = 'black';
  ctx.fillRect(0, 0, atlas.width, atlas.height);
  for (const [x,sourceY,r] of profile.photophores) {
    const y=sourceY+profile.offsetY;
    const glow = ctx.createRadialGradient(x,y,0,x,y,r*2.4);
    glow.addColorStop(0,'white');
    glow.addColorStop(.25,'#f5f5f5');
    glow.addColorStop(.52,'#525252');
    glow.addColorStop(1,'black');
    ctx.fillStyle = glow;
    ctx.fillRect(x-r*2.4,y-r*2.4,r*4.8,r*4.8);
  }
  return new T.CanvasTexture(canvas);
}

const vertexShader = `
  attribute vec2 fin;
  attribute vec4 swim;
  uniform float time, amplitude;
  uniform vec2 flex;
  varying vec2 vUv;
  varying vec3 wp, wn;
  varying float tissue, variation;
  void main(){
    float u=clamp(.5-position.x,0.,1.);
    float phase=time*swim.y + swim.x;
    phase += .24*sin(phase*.26);
    float wave=phase-u*flex.y;
    float glide=.68+.32*smoothstep(-.68,.69,sin(time*.76+swim.w));
    float amplitudeNow=amplitude*glide;
    float envelope=amplitudeNow*(.018+.982*pow(u,flex.x));
    float bend=envelope*sin(wave);
    float slope=.982*amplitudeNow*flex.x*pow(u,flex.x-1.)*sin(wave)-flex.y*envelope*cos(wave);
    float scull=sin(phase*.61+u*3.);
    vec3 p=position;
    p.z+=bend + fin.y*.024*scull;
    p.y+=abs(fin.y)*.009*cos(phase*.61+u*3.);
    p.x+=.011*u*u*(1.+cos(wave*2.));
    vec3 n=vec3(normal.x+slope*normal.z,normal.y,normal.z);
    mat4 world=modelMatrix*instanceMatrix;
    wp=(world*vec4(p,1.)).xyz;
    wn=normalize(mat3(world)*n);
    vUv=uv; tissue=fin.x; variation=swim.z;
    gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
  }`;

function fishMaterial(shared, texture, glowMap, profile, station, noise, waterColor) {
  const [x,y,r] = profile.eye;
  return new T.ShaderMaterial({
    side: T.DoubleSide, alphaToCoverage: true,
    defines: profile.photophores ? { LIGHT_ORGANS: 1 } : {},
    uniforms: {...shared, skin:{value:texture}, organs:{value:glowMap},
      presence:{value:1}, amplitude:{value:station.amplitude}, flex:{value:new T.Vector2(...station.flex)},
      eyePatch:{value:new T.Vector4(x/atlas.width,1-(y+profile.offsetY)/atlas.height,r/atlas.width,r/atlas.height)}},
    vertexShader,
    fragmentShader:`
      uniform sampler2D skin,organs;
      uniform float time,water,lamp,presence;
      uniform vec3 eye,beam;
      uniform vec4 eyePatch;
      varying vec2 vUv;
      varying vec3 wp,wn;
      varying float tissue,variation;
      ${noise}
      ${waterColor}
      void main(){
        vec4 tex=texture2D(skin,vUv);
        if(tex.a<.055) discard;
        vec3 n=normalize(wn)*(gl_FrontFacing?1.:-1.);
        vec3 to=wp-eye, v=normalize(-to);
        float dist=length(to);
        vec3 key=normalize(vec3(-.26,.78,.52));
        float wrap=clamp(.52+.48*dot(n,key),0.,1.);
        float facing=clamp(dot(n,v),0.,1.);
        float flank=pow(1.-facing,2.7);
        float beamPower=smoothstep(.89,.995,dot(-v,beam))*lamp*exp(-.024*dist);
        vec3 silver=mix(vec3(.63,.86,.94),vec3(.24,.41,.48),water);
        vec3 col=tex.rgb*silver*(.41+.74*wrap)*variation;
        float lambert=max(0.,dot(n,v));
        col+=tex.rgb*vec3(.88,.82,.70)*beamPower*(.25+.75*lambert);
        float eyeMask=1.-smoothstep(.65,1.04,length((vUv-eyePatch.xy)/eyePatch.zw));
        float highlight=pow(max(0.,dot(n,normalize(key+v))),mix(32.,86.,eyeMask));
        float nacre=dot(tex.rgb,vec3(.25,.52,.23))*(1.-.43*tissue);
        col+=(vec3(.18,.31,.34)*highlight + vec3(.05,.12,.14)*flank)*nacre*(1.-.75*water);
        col+=vec3(.20,.29,.30)*beamPower*pow(lambert,20.)*(.24*nacre+.52*eyeMask);
        float caustic=pow(.5+.5*sin(wp.x*2.+wp.z*.74+sin(wp.y*2.8+time*.36)),8.);
        col+=vec3(.015,.034,.035)*caustic*wrap*nacre*(1.-water);
        #ifdef LIGHT_ORGANS
          col+=vec3(.26,.81,.79)*texture2D(organs,vUv).r*(.94+.06*sin(time*.61+variation*4.));
        #endif
        float clarity=exp(-max(dist-4.,0.)*(.021+.010*water))*presence;
        col=mix(oceanColor(-v),col,clarity);
        gl_FragColor=vec4(col,smoothstep(.055,.81,tex.a)*smoothstep(0.,.29,presence));
      }`
  });
}

export function createFish(scene, shared, noise, waterColor) {
  const texture = new T.TextureLoader().load(atlasUrl);
  texture.anisotropy = 4;
  const glowMap = lightOrgans(atlas.species[1]);
  const pose = new T.Object3D();
  pose.rotation.order = 'YZX';
  const materials = stations.map((config,zone) =>
    fishMaterial(shared,texture,glowMap,atlas.species[zone],config,noise,waterColor));
  let batches = [], capacity = 0;

  function shoalMember(i) {
    const group = Math.floor(i / 15), slot = i % 15, row = Math.floor(slot / 5);
    const spread = group ? 8 + (group % 4)*3 : 0;
    return [
      (slot%5-2)*1.65 + Math.sin(i*2.83)*.7 + spread*Math.sin(group*2.4),
      1+(1-row)*.85+Math.sin(i*7.3)*.48 + Math.sin(group*2.1)*2.9,
      -10-row*1.55+Math.cos(i*1.7)*1.7 - (group%7)*3.3,
      .23+.12*(.5+.5*Math.sin(i*8.9)), .13*Math.sin(i*3.3)+.24*Math.sin(group*1.9)
    ];
  }
  function reserve(count) {
    if (count <= capacity) return;
    for (const {mesh} of batches) {
      scene.remove(mesh);
      mesh.dispose();
      mesh.geometry.dispose();
    }
    batches = [];
    capacity = 2 ** Math.ceil(Math.log2(count));
    stations.forEach((config, zone) => {
      const close = [[0,0,0,1,0], ...config.companions];
      for (const distant of [false,true]) {
        const offset = distant ? close.length : 0;
        const members = distant ? Array.from({length: capacity-offset}, (_,i) => shoalMember(i)) : close;
        const geometry = fishGeometry(atlas.species[zone], !distant);
        const rhythms = members.flatMap((_,i) => [i*2.397+zone*.73+(distant ? .9 : 0),
          config.beat*(1+.13*Math.sin(i*6.1+zone)), 1-.12*(.5+.5*Math.sin(i*8.71)), i*1.8+zone]);
        geometry.setAttribute('swim',new T.InstancedBufferAttribute(new Float32Array(rhythms),4));
        const mesh = new T.InstancedMesh(geometry,materials[zone],members.length);
        mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
        mesh.frustumCulled = false;
        scene.add(mesh);
        batches.push({zone,config,distant,members,mesh,offset});
      }
    });
  }
  // Local clocks let the first pass through a newly reached station start within view.
  const clocks = [0,0,0];
  let lastTime=shared.time.value;
  return function swim(time, level, aspect, count) {
    reserve(count);
    // A dive redistributes one population between adjacent habitats, including mid-transition.
    const lower = Math.min(stations.length-1,Math.floor(level));
    const deeper = Math.round(count*T.MathUtils.smoothstep(level-lower,.08,.92));
    const delta=Math.max(0,time-lastTime);
    lastTime=time;
    for (let i=0; i<clocks.length; i++) {
      if (Math.abs(level-i)<.94) clocks[i]+=delta;
      else clocks[i]=0;
    }
    const portrait=aspect<.8;
    for (const {zone,config,distant,members,mesh,offset} of batches) {
      const inZone = zone === lower ? count-deeper : zone === lower+1 ? deeper : 0;
      mesh.count = T.MathUtils.clamp(inZone-offset,0,members.length);
      const presence=1-T.MathUtils.smoothstep(Math.abs(level-zone),.12,.91);
      mesh.visible=mesh.count>0;
      if(!mesh.visible) continue;
      mesh.material.uniforms.presence.value=presence;
      const t=clocks[zone];
      const r=config.radius*(portrait ? .62 : 1);
      for (let i=0; i<mesh.count; i++) {
        const [dx,dy,dz,size,phase] = members[i];
        const a=t*config.rate+config.entry+phase+(distant ? .24 : 0);
        const heading=zone===1 ? -1 : 1;
        const wave=t*.37+i*.91;
        const x=(portrait ? 5.85 : config.focusX)+dx + heading*r*Math.sin(a);
        const y=config.height+dy+.22*Math.sin(wave)+.17*Math.sin(a*2.);
        const z=config.nearZ+dz+config.loopDepth*(Math.cos(a)-1)-(1-presence)*12;
        const vx=heading*r*config.rate*Math.cos(a);
        const vz=-config.loopDepth*config.rate*Math.sin(a);
        const vy=.0814*Math.cos(wave)+.34*config.rate*Math.cos(2.*a);
        pose.position.set(x,y,z);
        const steering=i===0 ? 0 : .085*Math.sin(wave*1.43);
        pose.rotation.set(.075*Math.sin(a)+.026*Math.sin(wave),Math.atan2(-vz,vx)+steering,
          Math.atan2(vy,Math.hypot(vx,vz))*.65,'YZX');
        pose.scale.setScalar(config.length*size*(portrait ? .88 : 1));
        pose.updateMatrix();
        mesh.setMatrixAt(i,pose.matrix);
      }
      mesh.instanceMatrix.needsUpdate=true;
    }
  };
}
