#!/usr/bin/env python3
"""Render an Anny configuration to a GLB file.

The script intentionally keeps the interface tiny: input JSON path and output GLB
path. It is called by scripts/anny-preview-server.mjs.
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import io
import json
import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]
ANNY_CACHE_DIR = PROJECT_ROOT / ".cache" / "anny"


def _fail(message: str, code: int = 1) -> None:
    print(message, file=sys.stderr)
    raise SystemExit(code)


def _load_payload(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001 - CLI boundary
        _fail(f"Could not read Anny payload: {exc}")


def _create_model(anny, model_config: dict):
    kind = model_config.get("kind", "fullbody")
    common = {
        "local_changes": bool(model_config.get("localChanges", True)),
        "remove_unattached_vertices": bool(model_config.get("removeUnattachedVertices", True)),
        "triangulate_faces": bool(model_config.get("triangulateFaces", False)),
        "default_pose_parameterization": model_config.get(
            "poseParameterization",
            "root_relative_world" if kind == "fullbody" else "root_relative",
        ),
        "extrapolate_phenotypes": bool(model_config.get("extrapolatePhenotypes", False)),
        "all_phenotypes": bool(model_config.get("allPhenotypes", False)),
        "cache_dirname": ANNY_CACHE_DIR,
    }

    if kind == "left-hand":
        return anny.create_hand_model(side="L", **common)

    if kind == "right-hand":
        return anny.create_hand_model(side="R", **common)

    if kind == "head":
        return anny.create_head_model(
            eyes=bool(model_config.get("headEyes", True)),
            tongue=bool(model_config.get("headTongue", True)),
            **common,
        )

    return anny.create_fullbody_model(
        rig=model_config.get("rig", "default"),
        topology=model_config.get("topology", "default"),
        **common,
    )


def render(input_path: Path, output_path: Path) -> None:
    try:
        import anny
        import roma
        import torch
        import trimesh
    except Exception as exc:  # noqa: BLE001 - dependency boundary
        _fail(
            "Missing Python dependencies. Install them with: "
            "python3 -m pip install anny trimesh torch roma\n"
            f"Import error: {exc}"
        )

    payload = _load_payload(input_path)
    dtype = torch.float32
    device = torch.device("cpu")

    # Anny currently prints every loaded target path while building the cache.
    # Suppress that noise so the preview server can return useful errors.
    with contextlib.redirect_stdout(io.StringIO()):
        model = _create_model(anny, payload.get("model", {})).to(dtype=dtype, device=device)
    batch_size = int(payload.get("batchSize", 1))
    batch_size = max(1, min(batch_size, 32))

    phenotype_values = payload.get("phenotype_kwargs", {})
    phenotype_kwargs = {
        key: torch.full((batch_size,), 0.5, dtype=dtype, device=device)
        for key in model.phenotype_labels
    }
    for key, value in phenotype_values.items():
        if key in phenotype_kwargs:
            phenotype_kwargs[key] = torch.full((batch_size,), float(value), dtype=dtype, device=device)

    local_change_values = payload.get("local_changes_kwargs", {})
    local_changes_kwargs = {
        key: torch.zeros((batch_size,), dtype=dtype, device=device)
        for key in getattr(model, "local_change_labels", [])
    }
    for key, value in local_change_values.items():
        if key in local_changes_kwargs:
            local_changes_kwargs[key] = torch.full((batch_size,), float(value), dtype=dtype, device=device)

    bone_count = len(model.bone_labels)
    bones_rotvec = torch.zeros((bone_count, 3), dtype=dtype, device=device)
    pose_values = payload.get("pose_rotvec_degrees", {})
    for label, rotation in pose_values.items():
        if label not in model.bone_labels:
            continue
        bone_index = model.bone_labels.index(label)
        bones_rotvec[bone_index] = torch.tensor(
            [
                float(rotation.get("x", 0)),
                float(rotation.get("y", 0)),
                float(rotation.get("z", 0)),
            ],
            dtype=dtype,
            device=device,
        )

    bones_rotmat = roma.rotvec_to_rotmat(torch.deg2rad(bones_rotvec))
    pose_parameters = roma.Rigid(
        bones_rotmat,
        torch.zeros((bone_count, 3), dtype=dtype, device=device),
    )[None].to_homogeneous()

    output = model(
        pose_parameters=pose_parameters,
        phenotype_kwargs=phenotype_kwargs,
        local_changes_kwargs=local_changes_kwargs,
        return_bone_ends=bool(payload.get("preview", {}).get("showBones", False)),
    )

    vertices = output["vertices"][0].detach().cpu().numpy()
    faces = model.faces.detach().cpu().numpy()

    scene = trimesh.Scene()
    alpha = 0.62 if payload.get("preview", {}).get("showBones", False) else 1.0
    mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
    mesh.visual = trimesh.visual.TextureVisuals(
        material=trimesh.visual.material.PBRMaterial(
            baseColorFactor=[0.38, 0.82, 0.82, alpha],
            metallicFactor=0.1,
            roughnessFactor=0.55,
            doubleSided=not payload.get("preview", {}).get("showBones", False),
            alphaMode="BLEND" if alpha < 1 else "OPAQUE",
        )
    )
    scene.add_geometry(mesh, node_name="anny_body")

    if payload.get("preview", {}).get("showBones", False):
        bone_heads = output["bone_heads"][0].detach().cpu()
        bone_tails = output["bone_tails"][0].detach().cpu()
        bone_material = trimesh.visual.TextureVisuals(
            material=trimesh.visual.material.PBRMaterial(
                baseColorFactor=[0.95, 0.28, 0.24, 1.0],
                roughnessFactor=1.0,
                doubleSided=True,
                alphaMode="OPAQUE",
            )
        )
        joint_material = trimesh.visual.TextureVisuals(
            material=trimesh.visual.material.PBRMaterial(
                baseColorFactor=[0.08, 0.1, 0.12, 1.0],
                roughnessFactor=1.0,
                doubleSided=True,
                alphaMode="OPAQUE",
            )
        )
        joint_sphere = trimesh.creation.icosphere(radius=0.012, subdivisions=2)
        joint_sphere.visual = joint_material

        for index, (head, tail) in enumerate(zip(bone_heads, bone_tails)):
            length = torch.norm(tail - head).item()
            if length <= 0.0001:
                continue

            cylinder = trimesh.creation.cylinder(radius=0.007, height=length, sections=16)
            direction = tail - head
            basis = roma.special_gramschmidt(
                torch.stack([direction, torch.tensor([0.0, 0.0, 1.0], dtype=dtype)], dim=-1)
            )
            rotation = torch.stack([basis[:, 2], basis[:, 1], basis[:, 0]], dim=-1)
            translation = (head + tail) / 2
            cylinder.visual = bone_material
            scene.add_geometry(
                cylinder,
                transform=roma.Rigid(rotation, translation).to_homogeneous().numpy(),
                node_name=f"bone_{model.bone_labels[index]}",
            )
            scene.add_geometry(
                joint_sphere.copy(),
                transform=roma.Rigid(torch.eye(3), head).to_homogeneous().numpy(),
                node_name=f"joint_{model.bone_labels[index]}",
            )

    view_transform = roma.Rigid(
        roma.euler_to_rotmat("x", [-90.0], degrees=True),
        torch.zeros(3),
    ).to_homogeneous().numpy()
    scene.apply_transform(view_transform)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    scene.export(output_path)


def _evaluate_vertices(payload: dict):
    try:
        import anny
        import roma
        import torch
    except Exception as exc:  # noqa: BLE001 - dependency boundary
        _fail(
            "Missing Python dependencies. Install them with: "
            "python3 -m pip install anny torch roma\n"
            f"Import error: {exc}"
        )

    dtype = torch.float32
    device = torch.device("cpu")

    with contextlib.redirect_stdout(io.StringIO()):
        model = _create_model(anny, payload.get("model", {})).to(dtype=dtype, device=device)

    phenotype_values = payload.get("phenotype_kwargs", {})
    phenotype_kwargs = {
        key: torch.full((1,), 0.5, dtype=dtype, device=device)
        for key in model.phenotype_labels
    }
    for key, value in phenotype_values.items():
        if key in phenotype_kwargs:
            phenotype_kwargs[key] = torch.full((1,), float(value), dtype=dtype, device=device)

    local_change_values = payload.get("local_changes_kwargs", {})
    local_changes_kwargs = {
        key: torch.zeros((1,), dtype=dtype, device=device)
        for key in getattr(model, "local_change_labels", [])
    }
    for key, value in local_change_values.items():
        if key in local_changes_kwargs:
            local_changes_kwargs[key] = torch.full((1,), float(value), dtype=dtype, device=device)

    bone_count = len(model.bone_labels)
    bones_rotvec = torch.zeros((bone_count, 3), dtype=dtype, device=device)
    pose_values = payload.get("pose_rotvec_degrees", {})
    for label, rotation in pose_values.items():
        if label not in model.bone_labels:
            continue
        bone_index = model.bone_labels.index(label)
        bones_rotvec[bone_index] = torch.tensor(
            [
                float(rotation.get("x", 0)),
                float(rotation.get("y", 0)),
                float(rotation.get("z", 0)),
            ],
            dtype=dtype,
            device=device,
        )

    bones_rotmat = roma.rotvec_to_rotmat(torch.deg2rad(bones_rotvec))
    pose_parameters = roma.Rigid(
        bones_rotmat,
        torch.zeros((bone_count, 3), dtype=dtype, device=device),
    )[None].to_homogeneous()

    output = model(
        pose_parameters=pose_parameters,
        phenotype_kwargs=phenotype_kwargs,
        local_changes_kwargs=local_changes_kwargs,
        return_bone_ends=False,
    )

    return (
        output["vertices"][0].detach().cpu().numpy(),
        model.faces.detach().cpu().numpy(),
    )


def _apply_view_transform(points):
    transformed = points.copy()
    transformed[:, 1] = points[:, 2]
    transformed[:, 2] = -points[:, 1]
    return transformed


def _sample_surface_points(vertices, faces, point_count: int, seed: int):
    import numpy as np

    triangles = vertices[faces]
    edge_a = triangles[:, 1] - triangles[:, 0]
    edge_b = triangles[:, 2] - triangles[:, 0]
    areas = np.linalg.norm(np.cross(edge_a, edge_b), axis=1) * 0.5
    total_area = float(areas.sum())

    if total_area <= 0:
        indices = np.linspace(0, len(vertices) - 1, min(point_count, len(vertices))).astype(int)
        return vertices[indices]

    rng = np.random.default_rng(seed)
    face_indices = rng.choice(len(faces), size=point_count, replace=True, p=areas / total_area)
    selected = triangles[face_indices]
    u = rng.random(point_count)
    v = rng.random(point_count)
    flip_mask = u + v > 1
    u[flip_mask] = 1 - u[flip_mask]
    v[flip_mask] = 1 - v[flip_mask]

    return selected[:, 0] + (selected[:, 1] - selected[:, 0]) * u[:, None] + (selected[:, 2] - selected[:, 0]) * v[:, None]


def render_points(input_path: Path, output_path: Path, point_count: int) -> None:
    payload = _load_payload(input_path)
    point_count = max(120, min(int(point_count), 8000))
    seed_material = json.dumps(payload, sort_keys=True).encode("utf-8")
    seed = int(hashlib.sha256(seed_material).hexdigest()[:16], 16) % (2**32)

    vertices, faces = _evaluate_vertices(payload)
    points = _sample_surface_points(vertices, faces, point_count, seed)
    points = _apply_view_transform(points)

    minimum = points.min(axis=0)
    maximum = points.max(axis=0)
    center = (minimum + maximum) / 2
    size = maximum - minimum

    result = {
        "source": "naver/anny",
        "generatedAt": payload.get("generatedAt"),
        "model": payload.get("model", {}),
        "pointCount": int(len(points)),
        "bounds": {
            "min": minimum.round(6).tolist(),
            "max": maximum.round(6).tolist(),
            "center": center.round(6).tolist(),
            "size": size.round(6).tolist(),
        },
        "points": points.round(6).tolist(),
    }

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(result), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["glb", "points"], default="glb")
    parser.add_argument("--point-count", type=int, default=1800)
    parser.add_argument("input_json", type=Path)
    parser.add_argument("output_file", type=Path)
    args = parser.parse_args()
    if args.mode == "points":
        render_points(args.input_json, args.output_file, args.point_count)
        return

    render(args.input_json, args.output_file)


if __name__ == "__main__":
    main()
