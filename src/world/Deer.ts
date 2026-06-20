import { abs, attribute, cross, distance, dot, float, Fn, fwidth, instancedArray, instanceIndex, mat3, max, min, mix, mx_noise_float, normalLocal, normalView, positionLocal, pow, sin, smoothstep, step, time, transformedNormalView, uniform, uv, varying, vec3, vec4 } from "three/tsl"
import * as THREE from "three/webgpu"

import {renderer, scene} from '@/world/scene'
import { GLTFLoader, MeshSurfaceSampler } from "three/examples/jsm/Addons.js"
import { DRACOLoader } from "three/examples/jsm/Addons.js"
import { emitter } from "@/utils/emitter"
import { gui } from "@/utils/guiPane"

type GridMap = Map<string, {
  ind: number,
  gridPos: THREE.Vector3
}>

const GridSize = .3
const DirSize = 3


function getSamleRes(mesh: THREE.Mesh, sampleCount: number){
  const posArr: THREE.Vector3[] = []
  const norArr: THREE.Vector3[] = []
  const gridMap: GridMap = new Map() // key: gridPos字符串 value: idx in posArr/norArr

  const sampler = new MeshSurfaceSampler(mesh).setWeightAttribute(null).build()
  const tempPos = new THREE.Vector3()
  const tempNor = new THREE.Vector3()
  for(let i=0;i<sampleCount;i++){
    sampler.sample(tempPos, tempNor)
    const p = tempPos.clone()
    const n = tempNor.clone()
    posArr.push(p)
    norArr.push(n)

    const gridPos = tempPos.toArray().map(item => Math.floor(item/GridSize))
    
    gridMap.set(`${gridPos.toString()}`, {
      ind: i,
      gridPos: new THREE.Vector3(...gridPos)
    })
  }

  return {
    posArr,
    norArr,
    gridMap
  }
}

function v3ToFloat32(v3s: THREE.Vector3[]){
  const arr = new Float32Array(v3s.length * 3)
  v3s.forEach((item, i) => {
    arr[i*3+0] = item.x
    arr[i*3+1] = item.y
    arr[i*3+2] = item.z
  })
  return arr
}


function getLinkRes(gridMap: GridMap){
  const linkSet: Set<string> = new Set()

  const dirs = [
    new THREE.Vector3(1,0,0),
    new THREE.Vector3(-1,0,0),
    new THREE.Vector3(0,1,0),
    new THREE.Vector3(0,-1,0),
    new THREE.Vector3(0,0,1),
    new THREE.Vector3(0,0,-1),

    new THREE.Vector3(1,1,1),
    new THREE.Vector3(-1,1,1),
    new THREE.Vector3(1,-1,1),
    new THREE.Vector3(1,1,-1),
    new THREE.Vector3(-1,-1,1),
    new THREE.Vector3(-1,1,-1),
    new THREE.Vector3(1,-1,-1),
    new THREE.Vector3(-1,-1,-1),
  ]
  
  for(let item of gridMap.values()){
    const {ind, gridPos} = item

    let closestDist = Infinity
    let closetInd = undefined

    for(let dirLen=1;dirLen<DirSize;dirLen++){
      
      dirs.forEach(dir => {
        const tarGridPos = gridPos.clone().add(dir.clone().multiplyScalar(dirLen))
        const tarGridMapKey = tarGridPos.toArray().toString()
        
        // 终点在grid里不存在
        if(!gridMap.has(tarGridMapKey)) return

        // 只找最近的
        const dist = gridPos.distanceToSquared(tarGridPos)
        
        if(dist < closestDist){
          const closetInd0 = gridMap.get(tarGridMapKey).ind
          if(linkSet.has(`${closetInd0},${ind}`)){
            return
          }
          closestDist = dist
          closetInd = closetInd0
        }
      })
    }
    
    
    if(closetInd) {
      linkSet.add(`${ind},${closetInd}`)
    }

  }

  const linkStart = []
  const linkEnd = []
  linkSet.forEach(item => {
    const [start, end] = item.split(',')
    linkStart.push(start)
    linkEnd.push(end)
  })
  
  return {
    linkStart,
    linkEnd
  }
}

export default async function Deer(){

  const loader = new GLTFLoader()
  const decoderLoader = new DRACOLoader()
  decoderLoader.setDecoderPath( import.meta.env.BASE_URL + 'draco/' )
  loader.setDRACOLoader(decoderLoader)
  const gltf = await loader.loadAsync(import.meta.env.BASE_URL + 'model/deer-transformed.glb')
  const mesh = gltf.scene.children[0] as THREE.Mesh
  const scale = 4
  mesh.geometry.scale(scale,scale,scale)
  mesh.visible = false
  scene.add(mesh)

  // const mesh = new THREE.Mesh(new THREE.BoxGeometry(5,5,5), new THREE.MeshBasicNodeMaterial())

  const linkCol = uniform(new THREE.Color(0.32941176470588235, 0.9725490196078431, 0.6705882352941176))
  const pointCol = uniform(new THREE.Color(0.6, 0.1607843137254902, 0.7607843137254902))
  

  const sampleCount = 5000
  const {posArr, norArr, gridMap} = getSamleRes(mesh, sampleCount)  
  const {linkStart, linkEnd} = getLinkRes(gridMap)

  
  const posBuffer = instancedArray(v3ToFloat32(posArr), 'vec3')
  const posRawBuffer = instancedArray(v3ToFloat32(posArr), 'vec3')
  const norBuffer = instancedArray(v3ToFloat32(norArr), 'vec3')
  const linkStartBuffer = instancedArray(new Float32Array(linkStart), 'float')
  const linkEndBuffer = instancedArray(new Float32Array(linkEnd), 'float')

  {
    const update = Fn(() => {
      const pos = posRawBuffer.element(instanceIndex)
      const nor = norBuffer.element(instanceIndex)
      const strength = smoothstep(0, 1, mx_noise_float(pos.add(time))).mul(.2)
      const offset = nor.mul(strength)
      posBuffer.element(instanceIndex).assign(pos.add(offset))
    })().compute(posArr.length)
    emitter.on('animate', () => {
      renderer.compute(update)
    })
  }

  {
    const mat = new THREE.MeshBasicNodeMaterial()
    const vStr = varying(float(0))
    mat.positionNode = Fn(() => {
      const pos = posBuffer.element(instanceIndex)
      
      vStr.assign(
        pow(mx_noise_float(pos.mul(.2).add(time)).mul(.5).add(.5), 2).mul(10)
      )
      return positionLocal.add(pos)
    })()
    mat.colorNode = Fn(() => {
      return pointCol.mul(vStr)
    })()
    const points = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(.03, 0),
      mat,
      posArr.length
    )
    points.frustumCulled = false
    scene.add(points)
  }

  {
    const r = .02
    const geo = new THREE.CylinderGeometry(r,r,1, 6,1)
    geo.rotateX(-Math.PI/2)
    const mat = new THREE.MeshBasicNodeMaterial()

    const links = new THREE.InstancedMesh(geo, mat, linkStart.length)
    links.frustumCulled = false
    const vStr = varying(float(0))
    mat.positionNode = Fn(() => {
      const pos = posBuffer.element(linkStartBuffer.element(instanceIndex))
      const pos2 = posBuffer.element(linkEndBuffer.element(instanceIndex))


      const dir = pos.sub(pos2).normalize()
      const dist = distance(pos, pos2)
      const pl = positionLocal.mul(vec3(1,1,dist)) // 拉伸长度适应距离

      const cen = pos.add(pos2).div(2)
      let up = vec3(0,1,0)
      const right = cross(dir, up).normalize()
      // @ts-ignore
      up = cross(right, dir).normalize()
      const rot = mat3(right, up, dir) // 旋转,链接两个点

      vStr.assign(
        mx_noise_float(pos.add(pos2).mul(.2).add(time)).mul(.5).add(.5).mul(2)
      )

      return rot.mul(pl).add(cen)
    })()
    mat.colorNode = Fn(() => {
      const col = linkCol.mul(vStr)
      return col
    })()
    scene.add(links)
  }


  gui.addColor(linkCol, 'value').name('linkCol').onChange(v => {console.log(v.toArray())});
  gui.addColor(pointCol, 'value').name('pointCol').onChange(v => {console.log(v.toArray())});

} 