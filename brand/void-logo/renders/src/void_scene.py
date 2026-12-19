# The Void cube in Blender (Cycles): builds the scene for one shot and renders it.
#
#   Blender -b --factory-startup -P void_scene.py -- --shot obsidian_light --res 2048 2048 --samples 256 \
#       --out renders/obsidian-light.png [--frames 0-179] [--blend scene.blend]
#
# Shots: obsidian_light, obsidian_dark, glass, monolith, turntable.
# The cube's six faces carry the layer maps from textures.html (R = grain z as 128 + 32·z, G = band glow,
# B = asteroid light / 200), mapped exactly as FACES3D in lib/void-core.js, so the iso view is the icon.
# Coordinates: void-core is Y-up; Blender is Z-up. A void-core point (x, y, z) sits at Blender (x, -z, y).

import argparse
import math
import os
import sys
import tempfile

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
TEX = os.path.join(HERE, 'textures', '{face}-{n}.png')
TEX_N = 2048  # the turntable uses 768: a face spans ~350 px there, so less minification and less sampling

FACES3D = {
    'top': dict(n=(0, 1, 0), O=(-1, 1, -1), U=(1, 0, 0), V=(0, 0, 1)),
    'left': dict(n=(0, 0, 1), O=(-1, 1, 1), U=(1, 0, 0), V=(0, -1, 0)),
    'right': dict(n=(1, 0, 0), O=(1, 1, 1), U=(0, 0, -1), V=(0, -1, 0)),
    'back': dict(n=(0, 0, -1), O=(1, 1, -1), U=(-1, 0, 0), V=(0, -1, 0)),
    'rear': dict(n=(-1, 0, 0), O=(-1, 1, -1), U=(0, 0, 1), V=(0, -1, 0)),
    'bottom': dict(n=(0, -1, 0), O=(-1, -1, 1), U=(1, 0, 0), V=(0, 0, -1)),
}
ISO_DIR = Vector((1, -1, 1)).normalized()  # from the cube toward the icon's viewer


def vc2b(p):
    x, y, z = p
    return Vector((x, -z, y))


def parse():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument('--shot', default='obsidian_light')
    ap.add_argument('--res', type=int, nargs=2, default=[1024, 1024])
    ap.add_argument('--samples', type=int, default=128)
    ap.add_argument('--out', help='output path (default: void.png in a new private temporary directory)')
    ap.add_argument('--frames', default=None, help='a-b: render an animation (turntable)')
    ap.add_argument('--blend', default=None, help='also save the scene here')
    ap.add_argument('--norender', action='store_true')
    ap.add_argument('--threshold', type=float, default=0.008)
    ap.add_argument('--variant', default='')
    return ap.parse_args(argv)


# ---------------------------------------------------------------------------------------------- scene setup

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == 'METAL'
    sc.cycles.device = 'GPU'
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.use_denoising = True
    sc.cycles.denoiser = 'OPENIMAGEDENOISE'
    sc.cycles.denoising_input_passes = 'RGB_ALBEDO_NORMAL'
    sc.cycles.denoising_quality = 'HIGH'
    sc.cycles.denoising_use_gpu = True
    sc.cycles.max_bounces = 16
    sc.cycles.glossy_bounces = 8
    sc.cycles.transmission_bounces = 16
    sc.cycles.transparent_max_bounces = 32
    sc.cycles.volume_bounces = 2
    sc.cycles.diffuse_bounces = 4
    sc.cycles.sample_clamp_indirect = 8.0
    sc.cycles.caustics_reflective = False
    sc.cycles.caustics_refractive = False
    sc.render.film_transparent = False
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    sc.view_settings.exposure = 0
    sc.view_settings.gamma = 1
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_depth = '16'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.render.use_persistent_data = True
    world = bpy.data.worlds.new('World')
    sc.world = world
    return sc


def collection(name):
    c = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(c)
    return c


def link(obj, coll):
    for c in obj.users_collection:
        c.objects.unlink(obj)
    coll.objects.link(obj)


# ------------------------------------------------------------------------------------------------- node kit

class Nodes:
    """Tiny helper for building node trees by value: sockets or floats in, sockets out."""

    def __init__(self, tree):
        self.t = tree
        self.n = tree.nodes
        self.l = tree.links

    def node(self, kind, **props):
        nd = self.n.new(kind)
        for k, v in props.items():
            setattr(nd, k, v)
        return nd

    def put(self, sock, val):
        if val is None:
            return
        if isinstance(val, bpy.types.NodeSocket):
            self.l.new(val, sock)
        elif isinstance(val, (tuple, list)):
            sock.default_value = val if len(val) == len(sock.default_value) else tuple(val) + (1.0,)
        else:
            sock.default_value = val

    def math(self, op, a, b=None, c=None, clamp=False):
        nd = self.node('ShaderNodeMath', operation=op, use_clamp=clamp)
        self.put(nd.inputs[0], a)
        if b is not None:
            self.put(nd.inputs[1], b)
        if c is not None:
            self.put(nd.inputs[2], c)
        return nd.outputs[0]

    def smooth(self, x, lo, hi, a=0.0, b=1.0):
        nd = self.node('ShaderNodeMapRange', interpolation_type='SMOOTHSTEP', clamp=True)
        self.put(nd.inputs['Value'], x)
        nd.inputs['From Min'].default_value = lo
        nd.inputs['From Max'].default_value = hi
        nd.inputs['To Min'].default_value = a
        nd.inputs['To Max'].default_value = b
        return nd.outputs['Result']

    def lin(self, x, lo, hi, a=0.0, b=1.0):
        nd = self.node('ShaderNodeMapRange', interpolation_type='LINEAR', clamp=True)
        self.put(nd.inputs['Value'], x)
        nd.inputs['From Min'].default_value = lo
        nd.inputs['From Max'].default_value = hi
        nd.inputs['To Min'].default_value = a
        nd.inputs['To Max'].default_value = b
        return nd.outputs['Result']

    def gray(self, x):
        nd = self.node('ShaderNodeCombineColor')
        for i in range(3):
            self.put(nd.inputs[i], x)
        return nd.outputs[0]


def image(path, non_color=True):
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = 'Non-Color' if non_color else 'sRGB'
    return img


# ----------------------------------------------------------------------------------------------- materials

def void_surface_material(face, p):
    """Obsidian: black stone with mineral flecks (the grain's bright tail) under a clear coat; the band and the
    asteroid glow faintly from within, the brightest flecks shine like stars."""
    mat = bpy.data.materials.new(f'void-{face}')
    mat.use_nodes = True
    N = Nodes(mat.node_tree)
    N.n.clear()
    out = N.node('ShaderNodeOutputMaterial')
    bsdf = N.node('ShaderNodeBsdfPrincipled')
    tex = N.node('ShaderNodeTexImage', interpolation='Cubic' if TEX_N > 1024 else 'Linear', extension='EXTEND')
    tex.image = image(TEX.format(face=face, n=TEX_N))
    sep = N.node('ShaderNodeSeparateColor')
    N.l.new(tex.outputs['Color'], sep.inputs[0])
    R, G, B = sep.outputs[0], sep.outputs[1], sep.outputs[2]
    z = N.math('MULTIPLY_ADD', R, 255 / 32, -128 / 32)  # grain, mean 0 sd 1
    zc = N.math('MINIMUM', N.math('MAXIMUM', z, -1.5), 4.5)
    flake = N.smooth(z, p['flake_lo'], p['flake_hi'])
    # albedo: near-black stone, lighter where the grain is bright, flecks much lighter
    alb = N.math('MULTIPLY_ADD', zc, p['alb_var'], p['alb_base'])
    alb = N.math('MAXIMUM', alb, 0.002)
    alb = N.math('MULTIPLY_ADD', flake, p['flake_alb'], alb)
    N.put(bsdf.inputs['Base Color'], N.gray(alb))
    N.put(bsdf.inputs['Metallic'], N.math('MULTIPLY', flake, p['flake_metal']))
    N.put(bsdf.inputs['Roughness'], N.math('MULTIPLY_ADD', flake, -0.15, p['rough']))
    bsdf.inputs['Specular IOR Level'].default_value = p['spec']
    bsdf.inputs['Coat Weight'].default_value = p['coat']
    bsdf.inputs['Coat Roughness'].default_value = p['coat_rough']
    bsdf.inputs['Coat IOR'].default_value = 1.5
    # emission: stars (flecks), band glow (grained), asteroid
    star = N.math('MULTIPLY', N.math('POWER', flake, 2.0), p['star'])
    star = N.math('ADD', star, N.math('MULTIPLY', N.smooth(z, 3.9, 4.6), p.get('glint', 0.0)))
    grainy = N.math('MULTIPLY_ADD', zc, 0.22, 0.8)
    band = N.math('MULTIPLY', N.math('MULTIPLY', G, grainy), p['band'])
    ast = N.math('MULTIPLY', B, p['ast'])
    em = N.math('ADD', N.math('ADD', star, band), ast)
    N.put(bsdf.inputs['Emission Color'], p.get('em_color', (1, 1, 1, 1)))
    N.put(bsdf.inputs['Emission Strength'], em)
    N.l.new(bsdf.outputs[0], out.inputs['Surface'])
    return mat


def glass_material(p):
    mat = bpy.data.materials.new('void-glass')
    mat.use_nodes = True
    N = Nodes(mat.node_tree)
    N.n.clear()
    out = N.node('ShaderNodeOutputMaterial')
    bsdf = N.node('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Base Color'].default_value = p.get('glass_tint', (0.96, 0.97, 0.98, 1))
    bsdf.inputs['Roughness'].default_value = p.get('glass_rough', 0.0)
    bsdf.inputs['IOR'].default_value = p.get('glass_ior', 1.47)
    bsdf.inputs['Transmission Weight'].default_value = 1.0
    N.l.new(bsdf.outputs[0], out.inputs['Surface'])
    return mat


def emission_material(name, strength=1.0, color=(1, 1, 1, 1), gradient=None, glossy_only=True, feather=(0.3, 0.3)):
    """An emitter for reflections: visible to glossy rays only, not sampled as a light. Its edges are feathered
    (feather = fraction of the card's width and height that fades out), so a face turning past it brightens
    and dims smoothly instead of showing a hard-edged rectangle."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    N = Nodes(mat.node_tree)
    N.n.clear()
    out = N.node('ShaderNodeOutputMaterial')
    em = N.node('ShaderNodeEmission')
    em.inputs['Color'].default_value = color
    tc = N.node('ShaderNodeTexCoord')
    sepx = N.node('ShaderNodeSeparateXYZ')
    N.l.new(tc.outputs['UV'], sepx.inputs[0])
    u, v = sepx.outputs[0], sepx.outputs[1]
    s = strength
    if gradient:
        # gradient = (axis 'X' or 'Y', start factor, end factor) across the card's own UVs
        s = N.math('MULTIPLY', N.lin(u if gradient[0] == 'X' else v, 0, 1, gradient[1], gradient[2]), strength)
    fu, fv = feather
    if fu > 0 or fv > 0:
        edge_u = N.math('MULTIPLY', N.smooth(u, 0, max(fu, 1e-3)), N.smooth(u, 1, 1 - max(fu, 1e-3)))
        edge_v = N.math('MULTIPLY', N.smooth(v, 0, max(fv, 1e-3)), N.smooth(v, 1, 1 - max(fv, 1e-3)))
        s = N.math('MULTIPLY', s, N.math('MULTIPLY', edge_u, edge_v))
    # a last multiplier the turntables keyframe (see dim_during_spin)
    dim = N.node('ShaderNodeMath', operation='MULTIPLY', name='intensity', label='intensity')
    N.put(dim.inputs[0], s)
    dim.inputs[1].default_value = 1.0
    s = dim.outputs[0]
    N.put(em.inputs['Strength'], s)
    N.l.new(em.outputs[0], out.inputs['Surface'])
    for target in (mat, getattr(mat, 'cycles', None)):
        try:
            target.emission_sampling = 'NONE' if glossy_only else 'AUTO'
        except Exception:
            pass
    return mat


# --------------------------------------------------------------------------------------------------- objects

def build_cube(name='VoidCube', bevel=0.011, segments=5, materials=None):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('UVMap')
    verts = {}

    def vert(p):
        k = tuple(round(c, 6) for c in p)
        if k not in verts:
            verts[k] = bm.verts.new(k)
        return verts[k]

    for i, (fname, f) in enumerate(FACES3D.items()):
        O, U, V = Vector(f['O']), Vector(f['U']), Vector(f['V'])
        corners = [(0, 0), (0, 1), (1, 1), (1, 0)]  # P00 P01 P11 P10: outward winding (U×V = −n)
        bf = bm.faces.new([vert(tuple(vc2b(O + 2 * u * U + 2 * v * V))) for u, v in corners])
        bf.material_index = i
        for loop, (u, v) in zip(bf.loops, corners):
            loop[uv].uv = (u, 1 - v)
    bm.normal_update()
    for f in bm.faces:
        assert f.normal.dot(f.calc_center_median()) > 0, 'inward face'
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    for m in materials or []:
        me.materials.append(m)
    if bevel > 0:
        mod = ob.modifiers.new('bevel', 'BEVEL')
        mod.width = bevel
        mod.segments = segments
        mod.limit_method = 'ANGLE'
        mod.harden_normals = True
        mod.profile = 0.5
        for p in me.polygons:
            p.use_smooth = True
    return ob


def plane(name, center, normal, size_u, size_v, up=Vector((0, 0, 1)), mat=None):
    """A rectangle facing along `normal`, its v axis as close to `up` as possible."""
    normal = Vector(normal).normalized()
    up = Vector(up)
    if abs(normal.dot(up)) > 0.99:
        up = Vector((0, 1, 0))
    u_ax = up.cross(normal).normalized()
    v_ax = normal.cross(u_ax).normalized()
    me = bpy.data.meshes.new(name)
    c = Vector(center)
    pts = [c - u_ax * size_u / 2 - v_ax * size_v / 2, c + u_ax * size_u / 2 - v_ax * size_v / 2, c + u_ax * size_u / 2 + v_ax * size_v / 2, c - u_ax * size_u / 2 + v_ax * size_v / 2]
    me.from_pydata([tuple(p) for p in pts], [], [(0, 1, 2, 3)])
    uvl = me.uv_layers.new(name='UVMap')
    for i, uvv in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]):
        uvl.data[i].uv = uvv
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if mat:
        me.materials.append(mat)
    return ob


def reflector(name, target, direction, dist, su, sv, strength, up=(0, 0, 1), gradient=None, color=(1, 1, 1, 1), feather=(0.3, 0.3)):
    """A card only reflections see: placed `dist` along `direction` from `target`, facing back at it."""
    d = Vector(direction).normalized()
    ob = plane(name, Vector(target) + d * dist, -d, su, sv, up=Vector(up), mat=emission_material(name, strength, color, gradient, feather=feather))
    ob.visible_camera = False
    ob.visible_diffuse = False
    ob.visible_shadow = False
    ob.visible_transmission = False
    ob.visible_volume_scatter = False
    ob.visible_glossy = True
    return ob


def area_light(name, loc, target, size, power, shape='DISK', size_y=None, color=(1, 1, 1), spread=180):
    ld = bpy.data.lights.new(name, 'AREA')
    ld.shape = shape
    ld.size = size
    if size_y:
        ld.size_y = size_y
    ld.energy = power
    ld.color = color
    ld.spread = math.radians(spread)
    ob = bpy.data.objects.new(name, ld)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = Vector(loc)
    look_at(ob, Vector(target))
    return ob


def look_at(ob, target, up=Vector((0, 0, 1))):
    d = (Vector(target) - ob.location).normalized()
    ob.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()


def camera(loc, target, lens=200, shift=(0, 0), ortho=None):
    cd = bpy.data.cameras.new('Camera')
    cd.lens = lens
    cd.sensor_width = 36
    cd.clip_start = 0.05
    cd.clip_end = 1000
    cd.shift_x, cd.shift_y = shift
    if ortho:
        cd.type = 'ORTHO'
        cd.ortho_scale = ortho
    ob = bpy.data.objects.new('Camera', cd)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = Vector(loc)
    look_at(ob, target)
    bpy.context.scene.camera = ob
    return ob


def light_link(light_ob, receivers=None, blockers=None):
    if receivers is not None:
        c = bpy.data.collections.new(light_ob.name + '-receivers')
        for o in receivers:
            c.objects.link(o)
        light_ob.light_linking.receiver_collection = c
    if blockers is not None:
        c = bpy.data.collections.new(light_ob.name + '-blockers')
        for o in blockers:
            c.objects.link(o)
        light_ob.light_linking.blocker_collection = c


def world_shader(color=(0, 0, 0), strength=1.0, glossy=None):
    """World: `color` for diffuse/camera rays; optionally a different `glossy` (color, strength) for reflections."""
    w = bpy.context.scene.world
    w.use_nodes = True
    N = Nodes(w.node_tree)
    N.n.clear()
    out = N.node('ShaderNodeOutputWorld')
    bg = N.node('ShaderNodeBackground')
    bg.inputs['Color'].default_value = (*color, 1)
    bg.inputs['Strength'].default_value = strength
    if glossy is None:
        N.l.new(bg.outputs[0], out.inputs['Surface'])
        return
    bg2 = N.node('ShaderNodeBackground')
    bg2.inputs['Color'].default_value = (*glossy[0], 1)
    bg2.inputs['Strength'].default_value = glossy[1]
    lp = N.node('ShaderNodeLightPath')
    mix = N.node('ShaderNodeMixShader')
    N.l.new(lp.outputs['Is Glossy Ray'], mix.inputs[0])
    N.l.new(bg.outputs[0], mix.inputs[1])
    N.l.new(bg2.outputs[0], mix.inputs[2])
    N.l.new(mix.outputs[0], out.inputs['Surface'])


# ------------------------------------------------------------------------------------------------------ shots

OBSIDIAN = dict(flake_lo=1.25, flake_hi=4.2, alb_base=0.016, alb_var=0.009, flake_alb=0.32, flake_metal=0.55, rough=0.42, spec=0.0, coat=1.0, coat_rough=0.012, star=0.11, band=0.08, ast=0.55, glint=1.6)

FLOOR_Z = -2.15  # the icon's shadow sits 1.074 edges below the front corner: the cube floats 0.575 edges up


def studio_reflections(k=1.0, left=0.55, right=0.12, top=0.15, hair=16.0, hair_width=12, front_scale=0.6, hair_feather=0.35):
    """Cards that set each visible face's tone in the iso pose (each flat face mirrors one direction to a
    near-orthographic camera) and strips whose reflections light the bevels of the three inner edges end to
    end, so they draw as the icon's hairlines. All are seen only in reflections, with feathered edges."""
    rl = Vector((-1, -1, -1)).normalized()  # the left face (-Y) mirrors this
    rr = Vector((1, 1, -1)).normalized()  # the right face (+X)
    rt = Vector((-1, 1, 1)).normalized()  # the top face (+Z)
    f = (hair_feather, 0.12)
    cards = [
        reflector('card-left', Vector((0, -1, 0)), rl, 4.5, 5, 5, left * k, gradient=('Y', 0.5, 1.5)),
        reflector('card-right', Vector((1, 0, 0)), rr, 4.5, 5, 5, right * k, gradient=('Y', 0.6, 1.4)),
        reflector('card-top', Vector((0, 0, 1)), rt, 4.5, 5, 5, top * k, gradient=('Y', 0.3, 1.8)),
        # hairlines: the front edge mirrors (1,-1,-1), the top-left edge (-1,-1,1), the top-right edge (1,1,1).
        # The front strip sits where turning side faces also look, so the turntable keeps it narrow.
        reflector('strip-front', Vector((1, -1, 0)), Vector((1, -1, -1)), 6, hair_width * front_scale, 5, hair * k, up=(0, 0, 1), gradient=('Y', 0.35, 1.3), feather=f),
        reflector('strip-topleft', Vector((0, -1, 1)), Vector((-1, -1, 1)), 6, hair_width, 5, hair * k, up=(1, 0, 0), feather=f),
        reflector('strip-topright', Vector((1, 0, 1)), Vector((1, 1, 1)), 6, hair_width, 5, hair * k, up=(0, 1, 0), feather=f),
    ]
    return cards


def rim_backdrop(strength=4.0, dist=8, size=22, feather=0.3):
    """A backdrop straight behind the cube, seen only in reflections: the silhouette's bevels mirror the view
    direction, so they light up as an outline. Turning faces also mirror it as they go edge-on, so the
    turntables use a small, soft one (±27°) that only catches faces at the very end of their turn."""
    view = -ISO_DIR
    return reflector('rim-backdrop', Vector((0, 0, 0)), view, dist, size, size, strength, up=(0, 0, 1), feather=(feather, feather))


def shot_obsidian(args, dark=False, turntable=False):
    sc = bpy.context.scene
    p = dict(OBSIDIAN)
    mats = [void_surface_material(f, p) for f in FACES3D]
    cube = build_cube(materials=mats)
    cube_coll = [cube]
    if turntable:  # softer, narrower strips: side faces sweep through them as the cube turns
        studio_reflections(right=0.12, hair=10, hair_width=10, front_scale=0.4, hair_feather=0.5)
    else:
        studio_reflections(right=0.2 if dark else 0.12)
    # key: low and frontal, a little left, so flecks read brightest on the left face and least on top
    key = area_light('key', Vector((0.45, -0.85, 0.18)).normalized() * 9, Vector((0, 0, 0)), 4, 900)
    light_link(key, receivers=cube_coll)
    if not dark:
        sc.render.film_transparent = True
        world_shader((0, 0, 0), 0.0)
        floor = plane('floor', (0, 0, FLOOR_Z), (0, 0, 1), 80, 80)
        floor.is_shadow_catcher = True
        floor.visible_glossy = False
        # the shadow: a dome-sized panel over the floor (the cube blocks part of it) plus an unshadowed fill,
        # so the floor darkens softly and only by about a fifth under the cube, as in the icon
        dome = area_light('shadow-dome', (0, 0, FLOOR_Z + 10), (0, 0, FLOOR_Z), 8, 2000)
        fill = area_light('shadow-fill', (0, 0, FLOOR_Z + 10), (0, 0, FLOOR_Z), 8, 5200)
        fill.data.use_shadow = False
        light_link(dome, receivers=[floor])
        light_link(fill, receivers=[floor])
    else:
        sc.render.film_transparent = False
        world_shader((0.0, 0.0, 0.0), 0.0)
        # rim: a backdrop straight behind the cube, seen only by the silhouette's bevels (they mirror the view
        # direction), so the outline lights up like the icon's on dark; faces mirror directions 70° away
        if turntable:
            rim_backdrop(strength=3.5, size=8, feather=0.45)
        else:
            rim_backdrop()
        floor = plane('floor', (0, 0, FLOOR_Z), (0, 0, 1), 80, 80)
        fm = bpy.data.materials.new('floor-matte')
        fm.use_nodes = True
        b = [x for x in fm.node_tree.nodes if x.type == 'BSDF_PRINCIPLED'][0]
        b.inputs['Base Color'].default_value = (0.03, 0.03, 0.031, 1)
        b.inputs['Roughness'].default_value = 1.0
        b.inputs['Specular IOR Level'].default_value = 0.0
        floor.data.materials.append(fm)
        floor.visible_glossy = False
        pool = area_light('pool', (0, 0, FLOOR_Z + 10), (0, 0, FLOOR_Z), 7, 300)
        light_link(pool, receivers=[floor])
    target = Vector((0, 0, 0))
    D = 34
    camera(target + ISO_DIR * D, target, lens=200, shift=(0, -0.018 if not dark else 0.0))
    return cube


def shot_wide(args):
    """3840x2160: the obsidian cube off-center on white, for hero layouts."""
    cube = shot_obsidian(args)
    cam = bpy.context.scene.camera
    cam.data.shift_x = -0.2
    cam.data.shift_y = -0.012
    cam.location = ISO_DIR * 52
    return cube


def load_galaxy():
    import importlib.util
    spec = importlib.util.spec_from_file_location('galaxy', os.path.join(HERE, 'galaxy.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def star_mesh(name, pos, bright, size):
    """Tiny octahedra with a per-vertex 'bright' attribute the star material reads."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    for (x, y, z), b, r in zip(pos, bright, size):
        vs = [bm.verts.new((x + dx * r, y + dy * r, z + dz * r)) for dx, dy, dz in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1))]
        for a, b2, c in ((0, 2, 4), (2, 1, 4), (1, 3, 4), (3, 0, 4), (2, 0, 5), (1, 2, 5), (3, 1, 5), (0, 3, 5)):
            bm.faces.new((vs[a], vs[b2], vs[c]))
    bm.to_mesh(me)
    bm.free()
    attr = me.attributes.new('bright', 'FLOAT', 'POINT')
    vals = []
    for b in bright:
        vals.extend([float(b)] * 6)
    attr.data.foreach_set('value', vals)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    mat = bpy.data.materials.new('star')
    mat.use_nodes = True
    N = Nodes(mat.node_tree)
    N.n.clear()
    out = N.node('ShaderNodeOutputMaterial')
    em = N.node('ShaderNodeEmission')
    at = N.node('ShaderNodeAttribute', attribute_name='bright', attribute_type='GEOMETRY')
    N.put(em.inputs['Strength'], N.math('MULTIPLY', at.outputs['Fac'], 2.2))
    em.inputs['Color'].default_value = (0.95, 0.97, 1.0, 1)
    N.l.new(em.outputs[0], out.inputs['Surface'])
    me.materials.append(mat)
    ob.visible_shadow = False
    return ob


def galaxy_volume(vdb_path, half, n, dens_k=6.0, emis_k=1.4, color=(0.92, 0.95, 1.0, 1), detail=True, depth_boost=0.0):
    """The nebula: the VDB gives the band's shape; a ridged fractal noise in the shader adds filaments finer
    than the grid, at no memory cost."""
    vol = bpy.data.volumes.new('Galaxy')
    vol.filepath = vdb_path
    ob = bpy.data.objects.new('Galaxy', vol)
    bpy.context.scene.collection.objects.link(ob)  # the VDB carries its own transform onto [-half, half]³
    mat = bpy.data.materials.new('nebula')
    mat.use_nodes = True
    N = Nodes(mat.node_tree)
    N.n.clear()
    out = N.node('ShaderNodeOutputMaterial')
    pv = N.node('ShaderNodeVolumePrincipled')
    ad = N.node('ShaderNodeAttribute', attribute_name='density', attribute_type='GEOMETRY')
    ae = N.node('ShaderNodeAttribute', attribute_name='emission', attribute_type='GEOMETRY')
    dens = ad.outputs['Fac']
    emis = ae.outputs['Fac']
    if detail:
        tc = N.node('ShaderNodeTexCoord')
        nz = N.node('ShaderNodeTexNoise', noise_type='RIDGED_MULTIFRACTAL', noise_dimensions='3D')
        nz.inputs['Scale'].default_value = 7.5
        nz.inputs['Detail'].default_value = 9.0
        nz.inputs['Roughness'].default_value = 0.62
        nz.inputs['Lacunarity'].default_value = 2.1
        try:
            nz.inputs['Offset'].default_value = 0.92
            nz.inputs['Gain'].default_value = 2.4
        except KeyError:
            pass
        N.l.new(tc.outputs['Object'], nz.inputs['Vector'])
        fil = N.lin(nz.outputs['Fac'], 0.1, 1.5, 0.12, 1.55)
        emis = N.math('MULTIPLY', emis, N.math('POWER', fil, 1.6))
        # dust lanes: a second, independent noise thickens the medium where the glow is not, so dark lanes cut it
        lane = N.node('ShaderNodeTexNoise', noise_dimensions='3D')
        lane.inputs['Scale'].default_value = 4.2
        lane.inputs['Detail'].default_value = 7.0
        lane.inputs['Roughness'].default_value = 0.6
        off = N.node('ShaderNodeVectorMath', operation='ADD')
        off.inputs[1].default_value = (13.7, -4.1, 8.3)
        N.l.new(tc.outputs['Object'], off.inputs[0])
        N.l.new(off.outputs[0], lane.inputs['Vector'])
        dens = N.math('MULTIPLY', dens, N.lin(lane.outputs['Fac'], 0.42, 0.68, 0.25, 3.2))
    if depth_boost:
        # inside smoke, light from deep in the cube is dimmed on its way out; brighten it by depth to compensate
        tc2 = N.node('ShaderNodeTexCoord')
        sp = N.node('ShaderNodeSeparateXYZ')
        N.l.new(tc2.outputs['Object'], sp.inputs[0])
        m = N.math('MAXIMUM', N.math('MAXIMUM', N.math('ABSOLUTE', sp.outputs[0]), N.math('ABSOLUTE', sp.outputs[1])), N.math('ABSOLUTE', sp.outputs[2]))
        emis = N.math('MULTIPLY', emis, N.math('MULTIPLY_ADD', N.math('SUBTRACT', 1.0, N.math('MINIMUM', m, 1.0)), depth_boost, 1.0))
    N.put(pv.inputs['Density'], N.math('MULTIPLY', dens, dens_k))
    pv.inputs['Density Attribute'].default_value = ''
    pv.inputs['Color'].default_value = (0.34, 0.35, 0.37, 1)
    pv.inputs['Absorption Color'].default_value = (0.0, 0.0, 0.0, 1)
    pv.inputs['Anisotropy'].default_value = 0.35
    N.put(pv.inputs['Emission Strength'], N.math('MULTIPLY', emis, emis_k))
    pv.inputs['Emission Color'].default_value = color
    N.l.new(pv.outputs[0], out.inputs['Volume'])
    vol.materials.append(mat)
    return ob


def shot_glass(args, turntable=False):
    sc = bpy.context.scene
    galaxy = load_galaxy()
    vdb_path = os.path.join(HERE, 'galaxy.vdb')
    half, n = 0.94, 208
    if not os.path.exists(vdb_path) or 'rebuild' in args.variant:
        P = galaxy.build(vdb_path, n=n, half=half)
    else:
        P = galaxy.band_loop_3d(0.18)
    g = glass_material({'glass_ior': 1.5})
    cube = build_cube('Glass', bevel=0.022, segments=6, materials=[g] * 6)
    # a glass case, not a solid block: walls 2.5% of the edge thick, so the nebula inside reads undistorted
    # while the walls pipe light to the edges like a real vitrine
    sol = cube.modifiers.new('walls', 'SOLIDIFY')
    sol.thickness = 0.05
    sol.offset = -1
    sol.use_even_offset = True
    sol.use_quality_normals = True
    galaxy_volume(vdb_path, half, n, dens_k=2.6, emis_k=3.0)
    pos, bright, size = galaxy.stars(P=P)
    star_mesh('Stars', pos, bright, size)
    # a small rock where the icon's asteroid is, inside the glass
    rock = bpy.data.meshes.new('rock')
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=0.034)
    rng = __import__('random').Random(3)
    for v in bm.verts:
        v.co *= 0.82 + 0.3 * rng.random()
    bm.to_mesh(rock)
    bm.free()
    rob = bpy.data.objects.new('Asteroid', rock)
    sc.collection.objects.link(rob)
    a = galaxy.ASTEROID_POS * __import__('numpy').array([0.84, 1, 1])
    rob.location = Vector(tuple(a))
    rob.scale = (1.0, 1.5, 0.9)
    rm = bpy.data.materials.new('rock')
    rm.use_nodes = True
    rb = [x for x in rm.node_tree.nodes if x.type == 'BSDF_PRINCIPLED'][0]
    rb.inputs['Base Color'].default_value = (0.05, 0.05, 0.05, 1)
    rb.inputs['Roughness'].default_value = 0.8
    rb.inputs['Emission Color'].default_value = (1, 1, 1, 1)
    rb.inputs['Emission Strength'].default_value = 0.6
    rock.materials.append(rm)
    for p in rock.polygons:
        p.use_smooth = True
    studio_reflections(left=0.2, right=0.1, top=0.08, hair=9.0)
    world_shader((0, 0, 0), 0.0)
    if turntable:
        rim_backdrop(strength=2.2, size=8, feather=0.45)
    else:
        rim_backdrop(strength=2.5)
    floor = plane('floor', (0, 0, FLOOR_Z), (0, 0, 1), 80, 80)
    fm = bpy.data.materials.new('floor-matte')
    fm.use_nodes = True
    b = [x for x in fm.node_tree.nodes if x.type == 'BSDF_PRINCIPLED'][0]
    b.inputs['Base Color'].default_value = (0.03, 0.03, 0.031, 1)
    b.inputs['Roughness'].default_value = 1.0
    b.inputs['Specular IOR Level'].default_value = 0.0
    floor.data.materials.append(fm)
    floor.visible_glossy = False
    pool = area_light('pool', (0, 0, FLOOR_Z + 10), (0, 0, FLOOR_Z), 7, 220)
    light_link(pool, receivers=[floor])
    sc.cycles.volume_step_rate = 1.0
    sc.cycles.volume_max_steps = 512
    target = Vector((0, 0, 0))
    camera(target + ISO_DIR * 34, target, lens=200, shift=(0, 0))
    return cube


def sky_world(glow=0.5, stars=2.0, glow_color=(0.78, 0.84, 1.0)):
    """Night sky: black above, a thin cold glow on the horizon, sparse stars of varied brightness."""
    w = bpy.context.scene.world
    w.use_nodes = True
    W = Nodes(w.node_tree)
    W.n.clear()
    out = W.node('ShaderNodeOutputWorld')
    tc = W.node('ShaderNodeTexCoord')
    sep = W.node('ShaderNodeSeparateXYZ')
    W.l.new(tc.outputs['Generated'], sep.inputs[0])
    elev = sep.outputs['Z']
    near = W.math('SUBTRACT', 1.0, W.math('MINIMUM', W.math('ABSOLUTE', elev), 1.0))
    band = W.math('MULTIPLY', W.math('POWER', near, 22.0), glow)
    haze = W.math('MULTIPLY', W.math('POWER', near, 5.0), glow * 0.12)
    vor = W.node('ShaderNodeTexVoronoi', feature='F1')
    vor.inputs['Scale'].default_value = 140
    W.l.new(tc.outputs['Generated'], vor.inputs['Vector'])
    core = W.smooth(vor.outputs['Distance'], 0.0, 0.11, 1.0, 0.0)
    rs = W.node('ShaderNodeSeparateColor')
    W.l.new(vor.outputs['Color'], rs.inputs[0])
    on = W.smooth(rs.outputs[0], 0.86, 1.0)
    bright = W.math('POWER', rs.outputs[1], 3.0)
    star = W.math('MULTIPLY', W.math('MULTIPLY', W.math('POWER', core, 3.0), on), W.math('MULTIPLY_ADD', bright, stars, 0.15 * stars))
    star = W.math('MULTIPLY', star, W.smooth(elev, 0.03, 0.3))
    tot = W.math('ADD', W.math('ADD', band, haze), star)
    col = W.node('ShaderNodeCombineColor')
    W.put(col.inputs[0], W.math('MULTIPLY', tot, glow_color[0]))
    W.put(col.inputs[1], W.math('MULTIPLY', tot, glow_color[1]))
    W.put(col.inputs[2], W.math('MULTIPLY', tot, glow_color[2]))
    bgc = W.node('ShaderNodeBackground')
    W.l.new(col.outputs[0], bgc.inputs['Color'])
    W.l.new(bgc.outputs[0], out.inputs['Surface'])


def shot_monolith(args):
    """Low and close: the cube resting on black glass under a night sky, its V and asteroid facing us."""
    sc = bpy.context.scene
    p = dict(OBSIDIAN)
    p.update(band=0.09, star=0.16, ast=0.9, flake_lo=1.75, flake_hi=4.5, flake_alb=0.26, alb_var=0.006)
    mats = [void_surface_material(f, p) for f in FACES3D]
    cube = build_cube(materials=mats, bevel=0.012)
    cube.location = (0, 0, 0)
    ground_z = -1.0
    # ground: polished black, reflecting the cube
    ground = plane('ground', (0, 0, ground_z), (0, 0, 1), 400, 400)
    gm = bpy.data.materials.new('ground')
    gm.use_nodes = True
    N = Nodes(gm.node_tree)
    b = [x for x in N.n if x.type == 'BSDF_PRINCIPLED'][0]
    b.inputs['Base Color'].default_value = (0.003, 0.003, 0.0035, 1)
    noise = N.node('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 3.0
    noise.inputs['Detail'].default_value = 6
    N.put(b.inputs['Roughness'], N.lin(noise.outputs['Fac'], 0.3, 0.7, 0.05, 0.2))
    ground.data.materials.append(gm)
    # sky: black overhead, a cold glow along the horizon, faint stars
    sky_world(glow=0.42, stars=2.4)
    # a low key from the front left lights the flecks; lights stay out of reflections, so the faces mirror only
    # the sky: dark above, the horizon's glow below
    key = area_light('key', (4, -12, 1.5), (0, 0, 0), 6, 1400, color=(0.9, 0.93, 1.0))
    fill = area_light('fill', (12, -3, 0.5), (0, 0, 0), 6, 500, color=(0.9, 0.93, 1.0))
    for l in (key, fill):
        l.visible_glossy = False
        l.visible_camera = False
        light_link(l, receivers=[cube])
    reflector('strip-front', Vector((1, -1, 0)), Vector((1, -1, -0.35)), 7, 3.0, 6, 4.0, up=(0, 0, 1))
    # camera: a hand above the ground, close, looking up at the front edge
    cam_dir = Vector((1, -1, 0)).normalized()
    loc = cam_dir * 4.4 + Vector((0, 0, ground_z + 0.1))
    camera(loc, Vector((0, 0, 0.42)), lens=20, shift=(0.0, -0.02))
    return cube


def spin_progress(f, n, hold=1 / 6):
    t = f / n
    if t < hold:
        return 0.0
    if t > 1 - hold:
        return 1.0
    x = (t - hold) / (1 - 2 * hold)
    return x * x * x * (x * (x * 6 - 15) + 10)  # smootherstep


def dim_during_spin(names, n, low=0.3):
    """Fades the named reflectors toward `low` while the cube turns and back to full at rest, so faces sweeping
    past them don't flash, while the resting pose keeps its hairlines and tones."""
    for name in names:
        ob = bpy.data.objects.get(name)
        if not ob or not ob.data.materials:
            continue
        node = ob.data.materials[0].node_tree.nodes.get('intensity')
        if not node:
            continue
        for f in range(n):
            k = spin_progress(f, n)
            ramp = lambda x: 0.0 if x <= 0 else 1.0 if x >= 1 else x * x * (3 - 2 * x)
            # full at rest; down to `low` within the first and last 8% of the turn (faces first face the
            # camera at 12.5% of it)
            node.inputs[1].default_value = 1 - (1 - low) * ramp(k / 0.08) * ramp((1 - k) / 0.08)
            node.inputs[1].keyframe_insert('default_value', frame=f)


def turntable_keys(cube, n, hold=1 / 6):
    """One full turn about the vertical, eased, resting in the iso pose at both ends: a seamless loop."""
    sc = bpy.context.scene
    sc.frame_start, sc.frame_end = 0, n - 1
    for f in range(n):
        t = f / n
        if t < hold:
            k = 0.0
        elif t > 1 - hold:
            k = 1.0
        else:
            x = (t - hold) / (1 - 2 * hold)
            k = x * x * x * (x * (x * 6 - 15) + 10)  # smootherstep
        cube.rotation_euler = Euler((0, 0, -2 * math.pi * k))
        cube.keyframe_insert('rotation_euler', frame=f)
    if cube.animation_data and cube.animation_data.action:
        try:
            for fc in cube.animation_data.action.fcurves:
                for kp in fc.keyframe_points:
                    kp.interpolation = 'LINEAR'
        except AttributeError:
            pass


def shot_turntable(args):
    """The obsidian still, turning. Rendered in two passes to save time: 'cube' (the floor still bounces light
    but camera rays pass it, so the background is free) and 'shadow' at low resolution (the cube hidden from
    the camera, so the shadow catcher's alpha is the whole image); composite.py stacks them over white."""
    global TEX_N
    TEX_N = 768
    sc = bpy.context.scene
    sc.cycles.max_bounces = 6
    sc.cycles.glossy_bounces = 3
    sc.cycles.diffuse_bounces = 2
    sc.cycles.transmission_bounces = 2
    sc.cycles.adaptive_min_samples = 16
    cube = shot_obsidian(args, turntable=True)
    turntable_keys(cube, 180)
    dim_during_spin(['strip-front'], 180, low=0.15)
    floor = bpy.data.objects.get('floor')
    if 'cube' in args.variant and floor:
        floor.visible_camera = False
    if 'shadow' in args.variant:
        cube.visible_camera = False
        cube.visible_glossy = False
    return cube


def shot_turntable_dark(args):
    """The night version turning: one opaque pass, the outline lit by the backdrop behind the cube."""
    global TEX_N
    TEX_N = 768
    sc = bpy.context.scene
    sc.cycles.max_bounces = 6
    sc.cycles.glossy_bounces = 3
    sc.cycles.diffuse_bounces = 2
    sc.cycles.adaptive_min_samples = 16
    cube = shot_obsidian(args, dark=True, turntable=True)
    turntable_keys(cube, 180)
    dim_during_spin(['strip-front'], 180, low=0.15)
    return cube


def shot_glass_turntable(args):
    """The glass case turning with its nebula, stars and asteroid: everything inside rides on one pivot."""
    cube = shot_glass(args, turntable=True)
    pivot = bpy.data.objects.new('Pivot', None)
    bpy.context.scene.collection.objects.link(pivot)
    for name in ('Glass', 'Galaxy', 'Stars', 'Asteroid'):
        ob = bpy.data.objects.get(name)
        if ob:
            ob.parent = pivot
    turntable_keys(pivot, 180)
    dim_during_spin(['strip-front', 'strip-topleft', 'strip-topright', 'card-left', 'card-right', 'card-top'], 180, low=0.15)
    return cube


# ------------------------------------------------------------------------------------------- the V through
# New shots (glass_through*, smoked_through*, monolith_through): the band is a winding curve through the volume
# instead of a loop on the faces, from lib/void-core.js (THROUGH's spline, throughPath, interiorStars, ASTEROID3D)
# via through.json, and it stays inside the cube. Nothing above changes for the original shots.

THROUGH_JSON = os.path.join(HERE, 'through.json')
THROUGH_VDB = os.path.join(HERE, 'through.vdb')
THROUGH_N, THROUGH_HALF = 180, 1.0  # the grid is the cube: nothing glows outside it


def through_assets(args):
    galaxy = load_galaxy()
    if not os.path.exists(THROUGH_VDB) or 'rebuild' in args.variant:
        T = galaxy.build_through(THROUGH_VDB, THROUGH_JSON, n=THROUGH_N, half=THROUGH_HALF)
    else:
        T = galaxy.load_through(THROUGH_JSON)
    return galaxy, T


def through_contents(T, stars_k=1.0, rock=True, nebula_k=1.0, depth_boost=0.0):
    """What lives inside the cube in the through shots: the band's nebula, stars at depth and the asteroid rock.
    Nothing glows outside the glass. Returns the objects that turn with the cube."""
    sc = bpy.context.scene
    # soft like the icon's band: the VDB's own cloud, without the shader's fine filaments
    objs = [galaxy_volume(THROUGH_VDB, THROUGH_HALF, THROUGH_N, dens_k=1.6, emis_k=1.5 * nebula_k, detail=False, depth_boost=depth_boost)]
    objs[0].name = 'Galaxy'
    pos = [s[0] for s in T['stars']]
    bright = [(0.5 + 5.5 * s[1] ** 1.6) * stars_k for s in T['stars']]
    size = [0.0011 + 0.0012 * s[2] for s in T['stars']]
    objs.append(star_mesh('Stars', pos, bright, size))
    if rock:
        me = bpy.data.meshes.new('rock')
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=3, radius=0.032)
        rr = __import__('random').Random(3)
        for v in bm.verts:
            v.co *= 0.82 + 0.3 * rr.random()
        bm.to_mesh(me)
        bm.free()
        rob = bpy.data.objects.new('Asteroid', me)
        sc.collection.objects.link(rob)
        rob.location = Vector(tuple(T['asteroid']))
        rob.scale = (1.0, 1.5, 0.9)
        rm = bpy.data.materials.new('rock')
        rm.use_nodes = True
        rb = [x for x in rm.node_tree.nodes if x.type == 'BSDF_PRINCIPLED'][0]
        rb.inputs['Base Color'].default_value = (0.05, 0.05, 0.05, 1)
        rb.inputs['Roughness'].default_value = 0.8
        rb.inputs['Emission Color'].default_value = (1, 1, 1, 1)
        rb.inputs['Emission Strength'].default_value = 0.55
        me.materials.append(rm)
        for poly in me.polygons:
            poly.use_smooth = True
        objs.append(rob)
    return objs


def pivot_turntable(objs, n=180):
    pivot = bpy.data.objects.new('Pivot', None)
    bpy.context.scene.collection.objects.link(pivot)
    for ob in objs:
        ob.parent = pivot
    turntable_keys(pivot, n)
    return pivot


def shot_glass_through(args, turntable=False):
    """The thin glass case of Glass Galaxy, holding only the V: in through the left face, to the center, out the top."""
    sc = bpy.context.scene
    galaxy, T = through_assets(args)
    g = glass_material({'glass_ior': 1.5})
    cube = build_cube('Glass', bevel=0.022, segments=6, materials=[g] * 6)
    sol = cube.modifiers.new('walls', 'SOLIDIFY')
    sol.thickness = 0.05
    sol.offset = -1
    sol.use_even_offset = True
    sol.use_quality_normals = True
    objs = [cube] + through_contents(T)
    studio_reflections(left=0.2, right=0.1, top=0.08, hair=9.0)
    world_shader((0, 0, 0), 0.0)
    if turntable:
        rim_backdrop(strength=2.2, size=8, feather=0.45)
    else:
        rim_backdrop(strength=2.5)
    floor = plane('floor', (0, 0, FLOOR_Z), (0, 0, 1), 80, 80)
    fm = bpy.data.materials.new('floor-matte')
    fm.use_nodes = True
    b = [x for x in fm.node_tree.nodes if x.type == 'BSDF_PRINCIPLED'][0]
    b.inputs['Base Color'].default_value = (0.03, 0.03, 0.031, 1)
    b.inputs['Roughness'].default_value = 1.0
    b.inputs['Specular IOR Level'].default_value = 0.0
    floor.data.materials.append(fm)
    floor.visible_glossy = False
    pool = area_light('pool', (0, 0, FLOOR_Z + 10), (0, 0, FLOOR_Z), 7, 220)
    light_link(pool, receivers=[floor])
    sc.cycles.volume_step_rate = 1.0
    sc.cycles.volume_max_steps = 512
    target = Vector((0, 0, 0))
    camera(target + ISO_DIR * 34, target, lens=200, shift=(0, 0))
    if turntable:
        pivot_turntable(objs)
        dim_during_spin(['strip-front', 'strip-topleft', 'strip-topright', 'card-left', 'card-right', 'card-top'], 180, low=0.15)
    return cube


def smoked_shell_material(face, p):
    """The skin of smoked obsidian: clear glass walls with the icon's grain kept as a faint dust of flecks."""
    mat = bpy.data.materials.new(f'smoked-{face}')
    mat.use_nodes = True
    N = Nodes(mat.node_tree)
    N.n.clear()
    out = N.node('ShaderNodeOutputMaterial')
    glass = N.node('ShaderNodeBsdfPrincipled')
    glass.inputs['Base Color'].default_value = p.get('tint', (0.97, 0.97, 0.98, 1))
    glass.inputs['Roughness'].default_value = 0.0
    glass.inputs['IOR'].default_value = p.get('ior', 1.5)
    glass.inputs['Transmission Weight'].default_value = 1.0
    fleck = N.node('ShaderNodeBsdfPrincipled')
    fleck.inputs['Base Color'].default_value = (0.55, 0.55, 0.56, 1)
    fleck.inputs['Roughness'].default_value = 0.35
    fleck.inputs['Emission Color'].default_value = (1, 1, 1, 1)
    fleck.inputs['Emission Strength'].default_value = p.get('fleck_glow', 0.06)
    tex = N.node('ShaderNodeTexImage', interpolation='Cubic' if TEX_N > 1024 else 'Linear', extension='EXTEND')
    tex.image = image(TEX.format(face=face, n=TEX_N))
    sep = N.node('ShaderNodeSeparateColor')
    N.l.new(tex.outputs['Color'], sep.inputs[0])
    z = N.math('MULTIPLY_ADD', sep.outputs[0], 255 / 32, -128 / 32)
    fl = N.math('MULTIPLY', N.smooth(z, p.get('fleck_lo', 1.9), p.get('fleck_hi', 4.2)), p.get('fleck', 0.5))
    mix = N.node('ShaderNodeMixShader')
    N.put(mix.inputs[0], fl)
    N.l.new(glass.outputs[0], mix.inputs[1])
    N.l.new(fleck.outputs[0], mix.inputs[2])
    N.l.new(mix.outputs[0], out.inputs['Surface'])
    return mat


def smoked_cube(p, bevel=0.011):
    """Smoked obsidian as a thin glass skin around a block of smoke. A solid refracting block mirrors whatever is
    inside it into copies (total internal reflection); a skin over an absorbing medium keeps the V single and
    gives real depth, the far parts dimmer than the near."""
    wall = p.get('wall', 0.035)
    shell = build_cube(materials=[smoked_shell_material(f, p) for f in FACES3D], bevel=bevel)
    sol = shell.modifiers.new('walls', 'SOLIDIFY')
    sol.thickness = wall
    sol.offset = -1
    sol.use_even_offset = True
    sol.use_quality_normals = True
    me = bpy.data.meshes.new('smoke')
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2 * (1 - wall - 0.002))
    bm.to_mesh(me)
    bm.free()
    smoke = bpy.data.objects.new('Smoke', me)
    bpy.context.scene.collection.objects.link(smoke)
    mat = bpy.data.materials.new('smoke')
    mat.use_nodes = True
    N = Nodes(mat.node_tree)
    N.n.clear()
    out = N.node('ShaderNodeOutputMaterial')
    absorb = N.node('ShaderNodeVolumeAbsorption')
    absorb.inputs['Color'].default_value = p.get('smoke_color', (0.36, 0.36, 0.38, 1))
    absorb.inputs['Density'].default_value = p.get('smoke', 1.6)
    scat = N.node('ShaderNodeVolumeScatter')
    scat.inputs['Color'].default_value = (0.8, 0.8, 0.82, 1)
    scat.inputs['Density'].default_value = p.get('haze', 0.08)
    scat.inputs['Anisotropy'].default_value = 0.3
    add = N.node('ShaderNodeAddShader')
    N.l.new(absorb.outputs[0], add.inputs[0])
    N.l.new(scat.outputs[0], add.inputs[1])
    N.l.new(add.outputs[0], out.inputs['Volume'])
    me.materials.append(mat)
    smoke.visible_shadow = True
    return shell, smoke


def shot_smoked_through(args, turntable=False, dark=False):
    """Smoked obsidian on white: the stone made translucent, so the V and the stars hang inside it."""
    sc = bpy.context.scene
    galaxy, T = through_assets(args)
    p = {'smoke': 2.6, 'smoke_color': (0.3, 0.3, 0.32, 1), 'haze': 0.05, 'tint': (0.5, 0.5, 0.51, 1)}
    cube, smoke = smoked_cube(p)
    # the smoke dims what's inside with depth, so the V and the stars burn brighter than in the clear case
    objs = [cube, smoke] + through_contents(T, nebula_k=4.2, stars_k=3.0, depth_boost=3.0)
    if turntable:
        studio_reflections(right=0.12, hair=10, hair_width=10, front_scale=0.4, hair_feather=0.5)
    else:
        studio_reflections()
    key = area_light('key', Vector((0.45, -0.85, 0.18)).normalized() * 9, Vector((0, 0, 0)), 4, 600)
    light_link(key, receivers=[cube])
    sc.render.film_transparent = True
    world_shader((0, 0, 0), 0.0)
    floor = plane('floor', (0, 0, FLOOR_Z), (0, 0, 1), 80, 80)
    floor.is_shadow_catcher = True
    floor.visible_glossy = False
    # seen through the glass the floor must read as the white it's composited onto; its lights are set for the
    # shadow's ratio, so its albedo brings it down to about 1.0
    fm = bpy.data.materials.new('floor-white')
    fm.use_nodes = True
    b = [x for x in fm.node_tree.nodes if x.type == 'BSDF_PRINCIPLED'][0]
    b.inputs['Base Color'].default_value = (0.22, 0.22, 0.22, 1)
    b.inputs['Roughness'].default_value = 1.0
    b.inputs['Specular IOR Level'].default_value = 0.0
    floor.data.materials.append(fm)
    dome = area_light('shadow-dome', (0, 0, FLOOR_Z + 10), (0, 0, FLOOR_Z), 8, 2000)
    fill = area_light('shadow-fill', (0, 0, FLOOR_Z + 10), (0, 0, FLOOR_Z), 8, 5200)
    fill.data.use_shadow = False
    light_link(dome, receivers=[floor])
    light_link(fill, receivers=[floor])
    sc.cycles.volume_step_rate = 1.0
    sc.cycles.volume_max_steps = 512
    target = Vector((0, 0, 0))
    camera(target + ISO_DIR * 34, target, lens=200, shift=(0, -0.018))
    if turntable:
        pivot_turntable(objs)
        dim_during_spin(['strip-front'], 180, low=0.15)
        if 'cube' in args.variant:
            floor.visible_camera = False
        if 'shadow' in args.variant:
            for ob in objs:
                ob.visible_camera = False
                ob.visible_glossy = False
    return cube


def shot_monolith_through(args):
    """The monolith in smoked obsidian: the V and its stars standing inside the stone under the night sky."""
    sc = bpy.context.scene
    galaxy, T = through_assets(args)
    p = {'smoke': 1.3, 'fleck': 0.45}
    cube, smoke = smoked_cube(p, bevel=0.012)
    through_contents(T, stars_k=1.2)
    ground_z = -1.0
    ground = plane('ground', (0, 0, ground_z), (0, 0, 1), 400, 400)
    gm = bpy.data.materials.new('ground')
    gm.use_nodes = True
    N = Nodes(gm.node_tree)
    b = [x for x in N.n if x.type == 'BSDF_PRINCIPLED'][0]
    b.inputs['Base Color'].default_value = (0.003, 0.003, 0.0035, 1)
    noise = N.node('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 3.0
    noise.inputs['Detail'].default_value = 6
    N.put(b.inputs['Roughness'], N.lin(noise.outputs['Fac'], 0.3, 0.7, 0.05, 0.2))
    ground.data.materials.append(gm)
    sky_world(glow=0.42, stars=2.4)
    key = area_light('key', (4, -12, 1.5), (0, 0, 0), 6, 900, color=(0.9, 0.93, 1.0))
    key.visible_glossy = False
    key.visible_camera = False
    light_link(key, receivers=[cube])
    reflector('strip-front', Vector((1, -1, 0)), Vector((1, -1, -0.35)), 7, 3.0, 6, 4.0, up=(0, 0, 1))
    sc.cycles.volume_step_rate = 1.0
    sc.cycles.volume_max_steps = 512
    cam_dir = Vector((1, -1, 0)).normalized()
    loc = cam_dir * 4.4 + Vector((0, 0, ground_z + 0.1))
    camera(loc, Vector((0, 0, 0.42)), lens=20, shift=(0.0, -0.02))
    return cube


SHOTS = {
    'obsidian_light': lambda a: shot_obsidian(a),
    'obsidian_dark': lambda a: shot_obsidian(a, dark=True),
    'wide': shot_wide,
    'glass': shot_glass,
    'monolith': shot_monolith,
    'turntable': shot_turntable,
    'turntable_dark': shot_turntable_dark,
    'glass_turntable': shot_glass_turntable,
    'glass_through': lambda a: shot_glass_through(a),
    'glass_through_turntable': lambda a: shot_glass_through(a, turntable=True),
    'smoked_through': lambda a: shot_smoked_through(a),
    'smoked_through_turntable': lambda a: shot_smoked_through(a, turntable=True),
    'monolith_through': shot_monolith_through,
}


def main():
    args = parse()
    sc = reset()
    sc.render.resolution_x, sc.render.resolution_y = args.res
    sc.render.resolution_percentage = 100
    sc.cycles.samples = args.samples
    sc.cycles.adaptive_threshold = args.threshold
    SHOTS[args.shot](args)
    if args.blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args.blend), compress=True, relative_remap=True)
        bpy.ops.file.make_paths_relative()
        bpy.ops.wm.save_mainfile(compress=True)
    if args.norender:
        return
    if args.out is None:
        args.out = os.path.join(tempfile.mkdtemp(prefix='void-render-'), 'void.png')
        print('Render output:', args.out)
    if args.frames:
        a, b = map(int, args.frames.split('-'))
        sc.frame_start, sc.frame_end = a, b
        sc.render.filepath = args.out
        bpy.ops.render.render(animation=True)
    else:
        sc.render.filepath = os.path.abspath(args.out)
        bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    main()
