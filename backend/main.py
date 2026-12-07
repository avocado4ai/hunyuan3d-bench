import os
import json
import uuid
import time
import asyncio
import shutil
import traceback
import logging
from pathlib import Path
from typing import Optional, List, Dict, Any
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, File, UploadFile, Form, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from pydantic_settings import BaseSettings
from PIL import Image
import io

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


class Settings(BaseSettings):
    PORT: int = 8034
    COMFY_DIRECT_URL: str = "http://host.docker.internal:8189"
    COMFY_PROMPT_URL: str = "http://host.docker.internal:8188"
    MEDIA_DIR: str = "/app/media"
    COMFYUI_OUTPUT_DIR: str = "/app/comfyui-output"
    STATE_DIR: str = "/app/state"

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"


settings = Settings()

MEDIA_DIR = Path(settings.MEDIA_DIR)
COMFYUI_OUTPUT_DIR = Path(settings.COMFYUI_OUTPUT_DIR)
STATE_DIR = Path(settings.STATE_DIR)
STATE_DIR.mkdir(parents=True, exist_ok=True)

WORKFLOW_DIR = Path(__file__).parent / "templates"
GEOMETRY_WF = WORKFLOW_DIR / "geometry_only.json"
FULL_PBR_WF = WORKFLOW_DIR / "full_pbr.json"


class JobParams(BaseModel):
    mode: str = Field(pattern="^(geometry|full_pbr)$")
    seed: Optional[int] = None
    steps: Optional[int] = None
    guidance_scale: Optional[float] = None
    octree_resolution: Optional[int] = None
    view_size: Optional[int] = None
    texture_size: Optional[int] = None


class JobStatus(BaseModel):
    id: str
    mode: str
    status: str  # queued, running, completed, failed
    created_at: float
    updated_at: float
    prompt_id: Optional[str] = None
    filename: Optional[str] = None
    error: Optional[str] = None
    params: Dict[str, Any]


def load_workflow_template(mode: str) -> dict:
    path = GEOMETRY_WF if mode == "geometry" else FULL_PBR_WF
    with open(path) as f:
        return json.load(f)


def apply_params_to_workflow(wf: dict, params: JobParams, image_name: str) -> dict:
    import copy
    wf = copy.deepcopy(wf)

    # Node 1: LoadImageWithTransparency - update image filename
    for node in wf.values():
        if node.get("class_type") == "Hy3D21LoadImageWithTransparency":
            node["inputs"]["image"] = image_name
            break

    # Apply parameter overrides
    for node in wf.values():
        ct = node.get("class_type")
        inputs = node.get("inputs", {})

        if ct == "Hy3D21MeshGenerator":
            if params.steps is not None:
                inputs["steps"] = params.steps
            if params.guidance_scale is not None:
                inputs["guidance_scale"] = params.guidance_scale
            if params.seed is not None:
                inputs["seed"] = params.seed

        elif ct == "Hy3D21VAEDecode":
            if params.octree_resolution is not None:
                inputs["octree_resolution"] = params.octree_resolution

        elif ct == "Hy3DMultiViewsGenerator":
            if params.view_size is not None:
                inputs["view_size"] = params.view_size
            if params.steps is not None:
                inputs["steps"] = params.steps
            if params.guidance_scale is not None:
                inputs["guidance_scale"] = params.guidance_scale
            if params.texture_size is not None:
                inputs["texture_size"] = params.texture_size
            if params.seed is not None:
                inputs["seed"] = params.seed

        elif ct == "Hy3D21ExportMesh":
            prefix = f"hunyuan3d_{params.mode}_"
            inputs["filename_prefix"] = prefix

    return wf


def save_job(job: JobStatus):
    (STATE_DIR / f"{job.id}.json").write_text(job.model_dump_json())


def load_job(job_id: str) -> Optional[JobStatus]:
    path = STATE_DIR / f"{job_id}.json"
    if not path.exists():
        return None
    return JobStatus.model_validate_json(path.read_text())


def list_jobs() -> List[JobStatus]:
    jobs = []
    for path in STATE_DIR.glob("*.json"):
        try:
            jobs.append(JobStatus.model_validate_json(path.read_text()))
        except Exception:
            pass
    jobs.sort(key=lambda j: j.created_at, reverse=True)
    return jobs


async def upload_image_to_comfy(client: httpx.AsyncClient, image_bytes: bytes, filename: str) -> str:
    """Upload image to ComfyUI /upload/image, returns the name ComfyUI assigned."""
    logger.info(f"Uploading image to ComfyUI: {filename}")
    files = {"image": (filename, image_bytes, "image/png")}
    resp = await client.post(f"{settings.COMFY_PROMPT_URL}/upload/image", files=files, timeout=30)
    resp.raise_for_status()
    data = resp.json()
    # ComfyUI returns {"name": "xxx.png", "subfolder": "", "type": "input"}
    logger.info(f"Image uploaded successfully: {data['name']}")
    return data["name"]


async def submit_workflow(client: httpx.AsyncClient, workflow: dict) -> str:
    """Submit workflow to ComfyUI /prompt, returns prompt_id."""
    logger.info(f"Submitting workflow to ComfyUI: {len(workflow)} nodes")
    payload = {"prompt": workflow}
    resp = await client.post(f"{settings.COMFY_PROMPT_URL}/prompt", json=payload, timeout=30)
    if resp.status_code != 200:
        logger.error(f"ComfyUI returned {resp.status_code}: {resp.text}")
    resp.raise_for_status()
    data = resp.json()
    logger.info(f"Workflow submitted, prompt_id: {data['prompt_id']}")
    return data["prompt_id"]


async def poll_history(client: httpx.AsyncClient, prompt_id: str, timeout: float = 1800) -> dict:
    """Poll /history/{prompt_id} until status is done or timeout."""
    start = time.monotonic()
    while time.monotonic() - start < timeout:
        resp = await client.get(f"{settings.COMFY_PROMPT_URL}/history/{prompt_id}", timeout=10)
        if resp.status_code == 200:
            data = resp.json()
            if prompt_id in data:
                return data[prompt_id]
        await asyncio.sleep(2)
    raise TimeoutError(f"Workflow {prompt_id} did not complete within {timeout}s")


def extract_output_filename(history: dict) -> Optional[str]:
    """Find the GLB filename from ComfyUI history outputs."""
    for node_id, node_output in history.get("outputs", {}).items():
        # Check for "3d" type outputs (from Hy3D21ExportMesh)
        if "3d" in node_output:
            for item in node_output["3d"]:
                if item.get("type") == "output" and item.get("filename", "").endswith(".glb"):
                    subfolder = item.get("subfolder", "")
                    if subfolder:
                        return f"{subfolder}/{item['filename']}"
                    return item["filename"]
        # Check for "trimesh" type outputs (from Hy3DInPaint)
        if "trimesh" in node_output:
            trimesh_output = node_output["trimesh"]
            # Trimesh might be a path string or have filename in nested structure
            if isinstance(trimesh_output, str) and trimesh_output.endswith(".glb"):
                return trimesh_output
            # If it's a dict, check for filename
            if isinstance(trimesh_output, dict) and "filename" in trimesh_output:
                filename = trimesh_output["filename"]
                if filename.endswith(".glb"):
                    subfolder = trimesh_output.get("subfolder", "")
                    if subfolder:
                        return f"{subfolder}/{filename}"
                    return filename
        # Check for "output_glb_path" (STRING output from Hy3DInPaint)
        if "output_glb_path" in node_output:
            path = node_output["output_glb_path"]
            if isinstance(path, str) and path.endswith(".glb"):
                return path
    return None


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    app.state.http_client = httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=5.0))
    yield
    # Shutdown
    await app.state.http_client.aclose()


app = FastAPI(title="Hunyuan3D Bench", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Static frontend
app.mount("/static", StaticFiles(directory="/app/frontend"), name="static")


@app.get("/healthz")
async def healthz():
    return {"status": "ok"}


@app.get("/")
async def index():
    return FileResponse("/app/frontend/index.html")


@app.post("/api/jobs", response_model=JobStatus)
async def create_job(
    request: Request,
    files: List[UploadFile] = File(...),
    mode: str = Form(...),
    seed: Optional[int] = Form(None),
    steps: Optional[int] = Form(None),
    guidance_scale: Optional[float] = Form(None),
    octree_resolution: Optional[int] = Form(None),
    view_size: Optional[int] = Form(None),
    texture_size: Optional[int] = Form(None),
):
    if mode not in ("geometry", "full_pbr"):
        raise HTTPException(400, "mode must be 'geometry' or 'full_pbr'")
    if not files:
        raise HTTPException(400, "at least one image required")

    # Read file content NOW (before request ends and UploadFile closes)
    file_contents = []
    for f in files:
        content = await f.read()
        file_contents.append((f.filename, content))

    job_id = uuid.uuid4().hex[:12]
    params = JobParams(
        mode=mode,
        seed=seed,
        steps=steps,
        guidance_scale=guidance_scale,
        octree_resolution=octree_resolution,
        view_size=view_size,
        texture_size=texture_size,
    )

    job = JobStatus(
        id=job_id,
        mode=mode,
        status="queued",
        created_at=time.time(),
        updated_at=time.time(),
        params=params.model_dump(),
    )
    save_job(job)

    # Process in background with file bytes
    asyncio.create_task(process_job(job_id, file_contents, params))

    return job


async def process_job(job_id: str, file_contents: List[tuple], params: JobParams):
    job = load_job(job_id)
    if not job:
        logger.error(f"Job {job_id} not found when starting processing")
        return

    client = app.state.http_client

    try:
        job.status = "running"
        job.updated_at = time.time()
        save_job(job)

        # Process first image only (Hunyuan3D takes single image)
        filename, content = file_contents[0]

        # Preprocess: ensure 500x500 RGBA PNG
        img = Image.open(io.BytesIO(content))
        if img.mode != "RGBA":
            # Warn but proceed - create alpha from white background
            if img.mode == "RGB":
                img = img.convert("RGBA")
            else:
                img = img.convert("RGBA")
        img = img.resize((500, 500), Image.Resampling.LANCZOS)

        buf = io.BytesIO()
        img.save(buf, format="PNG")
        png_bytes = buf.getvalue()

        # Upload to ComfyUI
        upload_name = f"hunyuan3d_{job_id}_input.png"
        comfy_image_name = await upload_image_to_comfy(client, png_bytes, upload_name)

        # Build workflow
        template = load_workflow_template(params.mode)
        workflow = apply_params_to_workflow(template, params, comfy_image_name)

        # Submit
        prompt_id = await submit_workflow(client, workflow)
        job.prompt_id = prompt_id
        job.updated_at = time.time()
        save_job(job)

        # Wait for completion
        history = await poll_history(client, prompt_id)

        # Extract output filename
        filename = extract_output_filename(history)
        
        # Fallback for full_pbr: check ComfyUI output folder for predicted filename
        if not filename and params.mode == "full_pbr":
            # The Hy3DInPaint node saves to comfyui/output/{output_mesh_name}.glb
            # but doesn't register in ComfyUI history
            template = load_workflow_template(params.mode)
            inpaint_node = template.get("10", {})
            output_mesh_name = inpaint_node.get("inputs", {}).get("output_mesh_name", "hunyuan3d_full_pbr")
            predicted_filename = f"{output_mesh_name}.glb"
            predicted_path = COMFYUI_OUTPUT_DIR / predicted_filename
            if predicted_path.exists():
                logger.info(f"Found output in ComfyUI output folder: {predicted_filename}")
                filename = predicted_filename
        
        if not filename:
            raise RuntimeError("No GLB output found in ComfyUI history")

        job.filename = filename
        job.status = "completed"
        job.updated_at = time.time()
        save_job(job)

    except Exception as e:
        error_msg = f"{type(e).__name__}: {e}"
        tb = traceback.format_exc()
        logger.error(f"Job {job_id} failed: {error_msg}\n{tb}")
        job.status = "failed"
        job.error = error_msg
        job.updated_at = time.time()
        save_job(job)


@app.get("/api/jobs", response_model=List[JobStatus])
async def get_jobs():
    return list_jobs()


@app.get("/api/jobs/{job_id}", response_model=JobStatus)
async def get_job(job_id: str):
    job = load_job(job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    return job


@app.head("/api/jobs/{job_id}/file")
@app.get("/api/jobs/{job_id}/file")
async def get_job_file(job_id: str):
    job = load_job(job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    if job.status != "completed" or not job.filename:
        raise HTTPException(409, "Job not completed or no output file")

    # Check both media dir and comfyui output dir
    file_path = MEDIA_DIR / job.filename
    if not file_path.exists():
        file_path = COMFYUI_OUTPUT_DIR / job.filename
    if not file_path.exists():
        raise HTTPException(404, "Output file not found on disk")

    return FileResponse(
        file_path,
        media_type="model/gltf-binary",
        filename=file_path.name,
        headers={"Content-Disposition": f'attachment; filename="{file_path.name}"'}
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=settings.PORT)