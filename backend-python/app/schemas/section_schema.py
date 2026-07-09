"""
章节请求和响应 Schema，用于章节结构生成和查询。
"""
from datetime import datetime

from pydantic import BaseModel, Field


class SectionNodeSchema(BaseModel):
    """章节树节点"""
    id: str = Field(..., description="章节唯一 ID")
    title: str = Field(..., description="章节标题")
    level: int = Field(..., ge=1, description="章节层级")
    order_index: int = Field(..., ge=0, description="同级顺序")
    children: list["SectionNodeSchema"] = Field(default_factory=list, description="子章节列表")


class SectionGenerateRequest(BaseModel):
    """章节生成请求"""
    document_id: str = Field(..., description="文档 ID")
    document_context: str = Field(..., description="文档全文上下文")


class SectionGenerateResponse(BaseModel):
    """章节生成响应"""
    document_id: str = Field(..., description="文档 ID")
    sections: list[SectionNodeSchema] = Field(..., description="生成的章节树")


class SectionAnalyzeRequest(BaseModel):
    """章节分析请求"""
    document_id: str = Field(..., description="文档 ID")
    section_id: str = Field(..., description="章节 ID")
    section_title: str = Field(..., description="章节标题")
    page_range: str | None = Field(default=None, description="页码范围（如 '1-5'）")
    section_context: str = Field(..., description="章节原文内容")


class SectionAnalysisContent(BaseModel):
    """章节分析结果 JSON"""
    summary: str = Field(..., description="中文总结")
    key_concepts: list[str] = Field(default_factory=list, description="核心概念")
    terms: list[dict] = Field(default_factory=list, description="专业术语")
    highlights: list[str] = Field(default_factory=list, description="重点提炼")
    source_refs: list[dict] = Field(default_factory=list, description="来源引用")


class SectionAnalyzeResponse(BaseModel):
    """章节分析响应"""
    section_id: str = Field(..., description="章节 ID")
    document_id: str = Field(..., description="文档 ID")
    content_markdown: str = Field(..., description="Markdown 格式分析结果")
    content_json: SectionAnalysisContent | None = Field(default=None, description="结构化 JSON")
    analysis_type: str = Field(default="section", description="分析类型")
    model_name: str | None = Field(default=None, description="使用的模型")
    created_at: datetime = Field(default_factory=lambda: datetime.now(), description="创建时间")