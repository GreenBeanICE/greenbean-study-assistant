"""
分析接口控制器，提供 AI 分析相关 API。
"""
from typing import Annotated

from fastapi import APIRouter, HTTPException, Depends
from fastapi import status as http_status

from app.services.analysis_service import process_and_save_analysis

router = APIRouter(prefix="/analysis", tags=["Analysis"])

_RESPONSE_400_BAD_REQUEST = {
    http_status.HTTP_400_BAD_REQUEST: {"description": "请求参数无效"}
}
_RESPONSE_500_INTERNAL_ERROR = {
    http_status.HTTP_500_INTERNAL_SERVER_ERROR: {"description": "服务器内部错误"}
}
_RESPONSE_400_AND_500 = {**_RESPONSE_400_BAD_REQUEST, **_RESPONSE_500_INTERNAL_ERROR}


@router.post(
    "/generate",
    responses=_RESPONSE_400_AND_500,
)
async def generate_analysis(
    request: dict,
):
    """
    对文档或章节生成 AI 分析。
    
    请求体格式:
    {
        "document_id": "文档 ID",
        "section_id": "章节 ID（可选，不传则为全文分析）",
        "document_context": "要分析的文本内容",
        "language": "输出语言（默认 zh）"
    }
    """
    document_id = request.get("document_id")
    section_id = request.get("section_id")
    document_context = request.get("document_context")
    language = request.get("language", "zh")

    if not document_id or not document_context:
        raise HTTPException(
            status_code=400,
            detail="document_id 和 document_context 为必填参数",
        )

    try:
        result = await process_and_save_analysis(
            document_id=document_id,
            section_id=section_id,
            document_context=document_context,
        )
        return {
            "code": 200,
            "message": "分析生成成功",
            "data": {
                "id": result.id,
                "document_id": result.document_id,
                "section_id": result.section_id,
                "analysis_type": result.analysis_type.value,
                "language": result.language,
                "content_markdown": result.content_markdown,
                "content_json": result.content_json,
                "model_name": result.model_name,
                "prompt_version": result.prompt_version,
                "created_at": result.created_at.isoformat(),
            },
        }
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"分析生成失败: {str(e)}")