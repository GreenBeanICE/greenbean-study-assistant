"""
Python 后端应用入口，创建 FastAPI 应用并注册路由。
"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.api import document_controller
from app.api import section_controller
from app.api import analysis_controller
from app.api import provider_router

app = FastAPI(title="Greenbean Study Assistant API")

# CORS 配置：允许前端开发服务器连接
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 注册路由
app.include_router(document_controller.router, prefix="/api")
app.include_router(section_controller.router, prefix="/api")
app.include_router(analysis_controller.router, prefix="/api")
app.include_router(provider_router.router, prefix="/api")
