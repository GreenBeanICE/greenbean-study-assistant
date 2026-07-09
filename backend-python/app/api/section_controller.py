"""
章节接口控制器，提供章节结构生成和章节分析相关 API。
"""
from typing import Annotated

from fastapi import APIRouter, HTTPException, Depends
from fastapi import status as http_status

from app.services.section_service import SectionService

router = APIRouter(prefix="/sections", tags=["Sections"])

_RESPONSE_400_BAD_REQUEST = {
    http_status.HTTP_400_BAD_REQUEST: {"description": "请求参数无效"}
}
_RESPONSE_500_INTERNAL_ERROR = {
    http_status.HTTP_500_INTERNAL_SERVER_ERROR: {"description": "服务器内部错误"}
}
_RESPONSE_400_AND_500 = {**_RESPONSE_400_BAD_REQUEST, **_RESPONSE_500_INTERNAL_ERROR}


def get_section_service() -> SectionService:
    """依赖注入：获取 SectionService 实例。"""
    return SectionService()


@router.post(
    "/generate",
    responses=_RESPONSE_400_AND_500,
)
async def generate_sections(
    request: dict,
    section_service: Annotated[SectionService, Depends(get_section_service)],
):
    """
    根据文档全文生成层级章节树。
    
    请求体格式:
    {
        "document_id": "文档 ID",
        "document_context": "文档全文上下文"
    }
    """
    document_id = request.get("document_id")
    document_context = request.get("document_context")

    if not document_id or not document_context:
        raise HTTPException(
            status_code=400,
            detail="document_id 和 document_context 为必填参数",
        )

    try:
        sections = await section_service.generate_sections(
            document_id=document_id,
            document_context=document_context,
        )
        return {
            "code": 200,
            "message": "章节结构生成成功",
            "data": {
                "document_id": document_id,
                "sections": sections,
            },
        }
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"章节结构生成失败: {str(e)}")


@router.get(
    "/{document_id}",
    responses=_RESPONSE_400_AND_500,
)
async def get_sections(
    document_id: str,
    section_service: Annotated[SectionService, Depends(get_section_service)],
):
    """
    获取已生成的章节树。
    """
    try:
        sections = section_service.get_sections(document_id)
        return {
            "code": 200,
            "data": {
                "document_id": document_id,
                "sections": sections,
            },
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"获取章节结构失败: {str(e)}")


@router.post(
    "/analyze-section",
    responses=_RESPONSE_400_AND_500,
)
async def analyze_section(
    request: dict,
    section_service: Annotated[SectionService, Depends(get_section_service)],
):
    """
    对指定章节生成 AI 分析。
    
    请求体格式:
    {
        "document_id": "文档 ID",
        "section_id": "章节 ID",
        "section_title": "章节标题",
        "section_context": "章节原文内容"
    }
    """
    document_id = request.get("document_id")
    section_id = request.get("section_id")
    section_title = request.get("section_title", "")
    section_context = request.get("section_context", "")

    if not document_id or not section_id or not section_context:
        raise HTTPException(
            status_code=400,
            detail="document_id、section_id 和 section_context 为必填参数",
        )

    try:
        result = await section_service.analyze_section(
            document_id=document_id,
            section_id=section_id,
            section_title=section_title,
            section_context=section_context,
        )
        return {
            "code": 200,
            "message": "章节分析生成成功",
            "data": result,
        }
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"章节分析失败: {str(e)}")


@router.post(
    "/store-units",
    responses=_RESPONSE_400_AND_500,
)
async def store_document_units(
    request: dict,
    section_service: Annotated[SectionService, Depends(get_section_service)],
):
    """
    存储文档单元，供章节内容查找使用。
    
    请求体格式:
    {
        "document_id": "文档 ID",
        "units": [文档单元列表]
    }
    """
    document_id = request.get("document_id")
    units = request.get("units", [])

    if not document_id or not units:
        raise HTTPException(
            status_code=400,
            detail="document_id 和 units 为必填参数",
        )

    try:
        # 将 DocumentUnit objects 转换为 dict 存储
        unit_dicts = []
        for unit in units:
            if hasattr(unit, "model_dump"):
                unit_dicts.append(unit.model_dump())
            else:
                unit_dicts.append(unit)

        section_service.store_document_units(document_id, unit_dicts)
        return {
            "code": 200,
            "message": "文档单元存储成功",
            "data": {"document_id": document_id, "unit_count": len(unit_dicts)},
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"文档单元存储失败: {str(e)}")