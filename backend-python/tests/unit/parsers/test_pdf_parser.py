# PDF 解析器测试占位文件，后续用于验证 PDF 解析逻辑。
# backend-python/tests/unit/parsers/test_pdf_parser.py
import pytest
from unittest.mock import MagicMock, patch
from app.parsers.pdf_parser import PDFParser

@pytest.mark.us25
def test_pdf_parser_extract_text_success():
    """
    测试 PDFParser 是否能正确循环读取页码并统计字符数
    """
    parser = PDFParser()
    
    # 模拟 fitz.open 返回的 document 对象
    with patch("fitz.open") as mock_fitz_open:
        mock_doc = MagicMock()
        mock_fitz_open.return_value = mock_doc
        
        # 模拟 PDF一共有 2 页
        mock_doc.__len__.return_value = 2
        
        # 模拟每一页提取出来的文本
        mock_page_1 = MagicMock()
        mock_page_1.get_text.return_value = "Welcome to Greenbean"
        
        mock_page_2 = MagicMock()
        mock_page_2.get_text.return_value = "MIAGE M1 Dev Project"
        
        # 让 load_page 按顺序返回这两页
        mock_doc.load_page.side_effect = [mock_page_1, mock_page_2]
        
        # 执行解析
        result = parser.parse(b"fake pdf binary stream")
        
        # 断言校验
        assert len(result) == 2
        assert result[0]["page_number"] == 1
        assert result[0]["char_count"] == 20
        assert result[0]["parser_name"] == "PDFParser"
        assert result[0]["parser_version"] == "1.0.0"
        assert result[0]["metadata"]["source_type"] == "pdf"
        assert result[0]["metadata"]["headings"] == []
        assert result[0]["metadata"]["paragraphs_count"] == 1
        assert result[1]["page_number"] == 2
        assert result[1]["char_count"] == 20
        assert result[1]["parser_name"] == "PDFParser"
        assert result[1]["parser_version"] == "1.0.0"
        
        # 确保 doc.close() 安全关闭了流
        mock_doc.close.assert_called_once()


@pytest.mark.us25
def test_pdf_parser_normalizes_french_spacing_diacritics():
    parser = PDFParser()
    extracted_text = "ann´ee commenc´e `a\nUse `value` here\ndéjà"
    expected_text = "année commencé à\nUse `value` here\ndéjà"

    with patch("fitz.open") as mock_fitz_open:
        mock_doc = MagicMock()
        mock_page = MagicMock()
        mock_fitz_open.return_value = mock_doc
        mock_doc.__len__.return_value = 1
        mock_doc.load_page.return_value = mock_page
        mock_page.get_text.return_value = extracted_text

        result = parser.parse(b"fake pdf binary stream")

    assert result[0]["content"] == expected_text
    assert result[0]["char_count"] == len(expected_text)
    mock_doc.close.assert_called_once()


def test_pdf_parser_builds_versioned_layout_with_local_character_ranges(
    text_two_pages_pdf_bytes,
):
    page = PDFParser().parse(text_two_pages_pdf_bytes)[0]

    layout = page["layout"]
    assert layout["schema_version"] == 1
    assert layout["surface"]["number"] == 1
    assert layout["surface"]["width"] > 0
    assert layout["surface"]["height"] > 0
    assert layout["text_spans"]

    for span in layout["text_spans"]:
        assert 0 <= span["start"] < span["end"] <= len(page["content"])
        assert page["content"][span["start"]:span["end"]].strip()
        assert span["regions"]
        for region in span["regions"]:
            assert 0 <= region["x"] <= 1
            assert 0 <= region["y"] <= 1
            assert 0 < region["width"] <= 1
            assert 0 < region["height"] <= 1
            assert region["x"] + region["width"] <= 1.000001
            assert region["y"] + region["height"] <= 1.000001


def test_pdf_parser_layout_covers_accented_text_across_lines(
    text_two_pages_pdf_bytes,
):
    page = PDFParser().parse(text_two_pages_pdf_bytes)[0]
    phrase_start = page["content"].index("défis")
    phrase_end = page["content"].index("sociaux") + len("sociaux")

    overlapping_spans = [
        span
        for span in page["layout"]["text_spans"]
        if span["end"] > phrase_start and span["start"] < phrase_end
    ]

    assert len(overlapping_spans) >= 2
    assert all(span["regions"] for span in overlapping_spans)
