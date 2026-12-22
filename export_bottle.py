"""Run with Blender in background mode. Exports the selected bottle to public/bottle.glb."""
from pathlib import Path
import json
import struct
import tempfile
import zlib
import bpy
import bmesh
import numpy as np

project = Path(__file__).resolve().parent
output = project / 'public' / 'bottle.glb'
obj, = [o for o in bpy.context.scene.objects if o.type == 'MESH']
assert abs(obj.dimensions.z - .186) < 1e-5

def active_shader(material):
    nodes = material.node_tree.nodes
    output_node = next(n for n in nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output)
    return output_node.inputs['Surface'].links[0].from_node

def png(path, rgb):
    height, width, _ = rgb.shape
    def chunk(kind, data):
        return (struct.pack('>I', len(data)) + kind + data
                + struct.pack('>I', zlib.crc32(kind + data)))
    rows = b''.join(b'\0' + row.tobytes() for row in rgb)
    header = struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)
    path.write_bytes(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',header)
                     +chunk(b'IDAT',zlib.compress(rows,9))+chunk(b'IEND',b''))

def srgb(v):
    v = np.asarray(v)
    return np.where(v <= .0031308, v*12.92, 1.055*v**(1/2.4)-.055)

top = next(m for m in obj.data.materials if m.name.startswith('Cap top |'))
node = active_shader(top)
assert node.type == 'MIX_SHADER'
base = node.inputs[1].links[0].from_node
silver = node.inputs[2].links[0].from_node
mask = node.inputs[0].links[0].from_node.image
w,h = mask.size
pixels = np.empty(w*h*4,np.float32)
mask.pixels.foreach_get(pixels)
m = pixels.reshape(h,w,4)[::-2,::2,0,None]
def mix_input(name, count):
    a,b = (n.inputs[name].default_value for n in (base,silver))
    if count>1:
        a,b=np.array(a)[:count],np.array(b)[:count]
    return a+(b-a)*m

glass = next(mat for mat in obj.data.materials if mat.name.startswith('Clear bottle glass'))
label = next(mat for mat in obj.data.materials if mat.name.startswith('Shrink sleeve | Label'))
label.use_backface_culling = True
glass.use_backface_culling = True
heel = active_shader(glass)
heel.inputs['Base Color'].default_value = (.98, .98, .97, 1)
heel.inputs['IOR'].default_value = 1.46
heel.inputs['Roughness'].default_value = .085
heel.inputs['Transmission Weight'].default_value = .94

label_edge = .0016
old_label_edge = .0036
glass_slots = {i for i,m in enumerate(obj.data.materials) if m == glass}
label_slots = {i for i,m in enumerate(obj.data.materials) if m == label}

def extend_label():
    bm=bmesh.new()
    bm.from_mesh(obj.data)
    uv=bm.loops.layers.uv.active
    assert uv
    affected=[
        f for f in bm.faces if f.material_index in glass_slots
        and min(v.co.xy.length for v in f.verts)>.023
        and min(v.co.z for v in f.verts)<label_edge
        and max(v.co.z for v in f.verts)>label_edge
    ]
    assert affected
    cut=set(affected)
    for face in affected:
        cut.update(face.edges)
        cut.update(face.verts)
    bmesh.ops.bisect_plane(bm,geom=list(cut),dist=1e-8,
        plane_co=(0,0,label_edge),plane_no=(0,0,1))
    extended=[]
    for face in bm.faces:
        if face.material_index not in glass_slots:
            continue
        if not all(v.co.xy.length>.023 and label_edge-1e-8<=v.co.z<=old_label_edge+1e-8 for v in face.verts):
            continue
        face.material_index=min(label_slots)
        face.smooth=True
        for loop in face.loops:
            # Only the unprinted lower margin is extended. Existing print stays in place.
            loop[uv].uv=(.5,.001)
        extended.append(face)
    assert extended
    assert all(e.is_manifold for e in bm.edges)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

def add_printless_liner():
    # Reversed shell faces only render from inside the bottle. The texture-free
    # liner also covers the cap underneath to hide the top graphic through the heel.
    lining=bpy.data.materials.new('Opaque charcoal lining')
    lining.use_nodes=True
    lining.use_backface_culling=True
    shader=active_shader(lining)
    shader.inputs['Base Color'].default_value=(.048,.044,.045,1)
    shader.inputs['Roughness'].default_value=.55
    vertices=[]
    faces=[]
    mapped={}
    for polygon in obj.data.polygons:
        if polygon.material_index in glass_slots:
            continue
        indices=[]
        for i in reversed(polygon.vertices):
            if i not in mapped:
                co=obj.data.vertices[i].co.copy()
                radius=co.xy.length
                if radius>.0002:
                    scale=(radius-.00016)/radius
                    co.x*=scale
                    co.y*=scale
                if co.z>.181:
                    co.z-=.0002*min(1,(co.z-.181)/.004)
                mapped[i]=len(vertices)
                vertices.append(tuple(co))
            indices.append(mapped[i])
        faces.append(indices)
    mesh=bpy.data.meshes.new('Bottle inner backing')
    mesh.from_pydata(vertices,[],faces)
    mesh.materials.append(lining)
    mesh.update()
    for face in mesh.polygons:
        face.use_smooth=True
    liner=bpy.data.objects.new('Bottle inner backing',mesh)
    obj.users_collection[0].objects.link(liner)
    liner.matrix_world=obj.matrix_world
    return liner

extend_label()
liner=add_printless_liner()
top.use_backface_culling=True

def set_heel_volume(path, material_name):
    # Specify the optical path for this single solid surface in the exported GLB.
    data=path.read_bytes()
    _,version,_,size,kind=struct.unpack_from('<4sIIII',data)
    assert version==2 and kind==0x4e4f534a
    gltf=json.loads(data[20:20+size])
    material=next(m for m in gltf['materials'] if m['name']==material_name)
    assert 'KHR_materials_transmission' in material['extensions']
    material['extensions']['KHR_materials_volume']={
        'thicknessFactor': .018,
        'attenuationDistance': .045,
        'attenuationColor': [.92,.95,.93],
    }
    used=gltf.setdefault('extensionsUsed',[])
    if 'KHR_materials_volume' not in used:
        used.append('KHR_materials_volume')
    js=json.dumps(gltf,ensure_ascii=False,separators=(',',':')).encode()
    js+=b' '*(-len(js)%4)
    binary=data[20+size:]
    path.write_bytes(struct.pack('<4sIIII',b'glTF',2,20+len(js)+len(binary),len(js),kind)+js+binary)

with tempfile.TemporaryDirectory(prefix='shushu-gltf-') as temp:
    temp=Path(temp)
    color_path=temp/'cap-base-color.png'
    mr_path=temp/'cap-metallic-roughness.png'
    png(color_path,np.rint(srgb(mix_input('Base Color',3))*255).astype(np.uint8))
    mr=np.concatenate([np.ones_like(m),mix_input('Roughness',1),mix_input('Metallic',1)],axis=2)
    png(mr_path,np.rint(mr*255).astype(np.uint8))

    tree=top.node_tree
    tree.nodes.clear()
    shader=tree.nodes.new('ShaderNodeBsdfPrincipled')
    surface=tree.nodes.new('ShaderNodeOutputMaterial')
    tree.links.new(shader.outputs['BSDF'],surface.inputs['Surface'])
    rgb=tree.nodes.new('ShaderNodeTexImage')
    rgb.image=bpy.data.images.load(str(color_path))
    rgb.extension='EXTEND'
    tree.links.new(rgb.outputs['Color'],shader.inputs['Base Color'])
    metallic=tree.nodes.new('ShaderNodeTexImage')
    metallic.image=bpy.data.images.load(str(mr_path))
    metallic.image.colorspace_settings.name='Non-Color'
    metallic.extension='EXTEND'
    channels=tree.nodes.new('ShaderNodeSeparateColor')
    tree.links.new(metallic.outputs['Color'],channels.inputs['Color'])
    tree.links.new(channels.outputs['Green'],shader.inputs['Roughness'])
    tree.links.new(channels.outputs['Blue'],shader.inputs['Metallic'])
    assert rgb.image.size[0]>0

    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    liner.select_set(True)
    bpy.context.view_layer.objects.active=obj
    obj.data.calc_loop_triangles()
    triangles=len(obj.data.loop_triangles)
    label_z=min(obj.data.vertices[i].co.z for p in obj.data.polygons
                if p.material_index in label_slots for i in p.vertices)
    assert abs(label_z-label_edge)<1e-6
    assert abs(obj.dimensions.z-.186)<.0001
    output.parent.mkdir(parents=True,exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(output),export_format='GLB',
        use_selection=True,export_yup=True,export_cameras=False,export_lights=False,
        export_materials='EXPORT',export_animations=False,
        export_meshopt_compression_enable=True,
        export_meshopt_extension='EXT_meshopt_compression')
    set_heel_volume(output,glass.name)
    print('WEB_EXPORT',triangles,output.stat().st_size)
