# case_ids: CH-021, PR-008, OR-008, OR-048
"""识别内核测试（issue #5321 包 1 · 页面快通道）

判据（issue #5321「验收判据」，逐条对应）：

1. **识别内核可被页面路径独立调用**（不依赖对话会话）——
   `test_recognize_runs_without_a_conversation_session` + 静态面（不 import 对话路径 / 记忆层）。
2. **管道确定性**：用固定夹具钉住 vision 输出后，「字段 → 表单」这一段可写**死断言** ——
   `TestExtractFieldsProduct` / `TestExtractFieldsOrder` 逐字段比对整张表（不是"包含"）。
3. **每个预填字段带 `[图片识别]` 标注** —— `TestMarker`：值非空 ⇒ `source == "[图片识别]"`；
   留空 ⇒ 无标注但必有 reason。
4. **提交动作不发生在端点 / Agent 侧** —— `TestNoWriteBoundary`：静态扫描 `app/vision/**`
   的写入缝 + **扫描器判别力红证**（注入一个写调用必须能被扫出来）+ 端点返回体恰好三个键。
5. **不确定的字段宁可不填**（错填比留空贵得多）—— 空值 / 置信度不足 / 订单侧手机号形状不合
   ⇒ **不填**并给 reason；且**订单侧阈值严于商品侧**（同一个 0.70 的置信度：商品留、订单弃）。

⚠️ 本文件**不落库**：识别结果只描述「填哪几格」，提交永远是人的动作（包 2 的同页填充通道不在本包）。
"""
import inspect
import json
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from langchain_core.messages import AIMessage

from app.vision.hint import HINT_DELIMITER_CLOSE, HINT_DELIMITER_OPEN
from app.vision.recognizer import (
    FIELD_MARKER,
    build_messages,
    extract_fields,
    extract_line_items,
    recognize,
)
from app.vision.targets import REFERENCE_KEYS, TARGET_FIELDS

VISION_DIR = Path(__file__).resolve().parents[2] / "app" / "vision"

# ── 固定夹具：钉住 vision 输出（真实模型只负责产出这段 JSON，其余全是确定性代码）──
PRODUCT_VISION_FIXTURE = """识别结果如下：
```json
{
  "fields": {
    "name":       {"value": "雪尼尔遮光窗帘", "confidence": 0.95},
    "color":      {"value": "3610-28 奶茶色", "confidence": 0.90},
    "material":   {"value": "雪尼尔", "confidence": 0.80},
    "craft":      {"value": "遮光", "confidence": 0.70},
    "door_width": {"value": null, "reason": "图片未标注门幅"},
    "price":      {"value": "128", "confidence": 0.92}
  }
}
```"""

ORDER_VISION_FIXTURE = """```json
{
  "fields": {
    "customer_name":    {"value": "王秀英", "confidence": 0.95},
    "customer_phone":   {"value": "138 0013 8000", "confidence": 0.90},
    "customer_address": {"value": "杭州市余杭区某小区", "confidence": 0.55},
    "items":            {"value": "雪尼尔遮光窗帘、纱帘", "confidence": 0.90},
    "quantity":         {"value": "3 套", "confidence": 0.88},
    "curtain_width":    {"value": "窗宽 2.8 米", "confidence": 0.92},
    "curtain_height":   {"value": "2.40 米", "confidence": 0.90}
  }
}
```"""


class VisionStub:
    """把 vision 调用钉在夹具上，并留下**实际发出的消息**供断言（内核其余部分全是真代码）。"""

    def __init__(self, payload: str = "", error: Exception = None):
        self.payload = payload
        self.error = error
        self.calls = []

    def install(self):
        llm = MagicMock()

        async def _ainvoke(messages):
            self.calls.append(messages)
            if self.error is not None:
                raise self.error
            return AIMessage(content=self.payload)

        llm.ainvoke = _ainvoke
        factory = MagicMock()
        factory.create_vision_llm = MagicMock(return_value=llm)
        return patch("app.vision.recognizer.LLMFactory", factory)

    def sent_content(self):
        return self.calls[0][0].content


# ══════════════════════════════════════════════════════════════════════════════
# 2. 管道确定性：「字段 → 表单」段的死断言
# ══════════════════════════════════════════════════════════════════════════════
class TestExtractFieldsProduct:
    def test_product_fixture_maps_to_an_exact_field_table(self):
        fields = extract_fields("product", PRODUCT_VISION_FIXTURE)
        # 🔴 issue #6386：`name` / `description` **不再**出现在识别字段表里
        #（它们是文案、不是图上的事实 ⇒ 改由 `[生意管家解读]` 给；真正的守卫在
        # tests/test_vision/test_copy_vs_infer.py）——所以这张表从 7 格缩到 5 格。
        assert [(f["key"], f["label"], f["value"], f["source"]) for f in fields] == [
            ("color", "颜色", "3610-28 奶茶色", FIELD_MARKER),
            ("material", "材质", "雪尼尔", FIELD_MARKER),
            ("craft", "工艺", "遮光", FIELD_MARKER),
            ("door_width", "门幅", None, None),
            ("price", "售价", "128", FIELD_MARKER),
        ]

    def test_uncertain_field_is_left_empty_with_a_reason(self):
        door_width = next(
            f for f in extract_fields("product", PRODUCT_VISION_FIXTURE)
            if f["key"] == "door_width"
        )
        assert door_width["value"] is None
        assert door_width["reason"] == "图片未标注门幅"
        assert door_width["source"] is None

    def test_field_order_is_the_schema_order_not_the_model_order(self):
        # 模型把 price 写在最前面，返回顺序仍必须是 schema 顺序（页面按它逐格填）
        shuffled = ('{"fields": {"price": {"value": "9", "confidence": 0.9}, '
                    '"color": {"value": "帘", "confidence": 0.9}}}')
        assert [f["key"] for f in extract_fields("product", shuffled)] == [
            "color", "material", "craft", "door_width", "price",
        ]


class TestExtractFieldsOrder:
    def test_order_fixture_maps_to_an_exact_field_table(self):
        fields = extract_fields("order", ORDER_VISION_FIXTURE)
        assert [(f["key"], f["label"], f["value"], f["source"]) for f in fields] == [
            ("customer_name", "客户名", "王秀英", FIELD_MARKER),
            ("customer_phone", "电话", "13800138000", FIELD_MARKER),
            ("customer_address", "地址", None, None),
            ("items", "商品明细", "雪尼尔遮光窗帘、纱帘", FIELD_MARKER),
            ("quantity", "数量", "3 套", FIELD_MARKER),
            ("curtain_width", "帘宽", "2.8", FIELD_MARKER),
            ("curtain_height", "帘高", "2.4", FIELD_MARKER),
            # 2026-09-29（issue #5794）：客户写明的**工艺要求**三格 —— 本夹具没写 ⇒ 整格留空
            # （`value=None` / `source=None`）。⚠️ 内核**不做语义判定**（原样透传），
            # 「中文 → 语义」的换算与「认不出就不落键」都在消费侧（建单页 `lib/image-recognize.ts`）。
            ("open_count", "打开方式", None, None),
            ("style", "款式", None, None),
            ("processing_items", "加工项", None, None),
            # 2026-12-15（issue #9688 D-4）：图上写明的整单备注 —— 本夹具没写 ⇒ 整格留空
            ("remark", "备注", None, None),
        ]

    def test_order_side_is_stricter_than_product_side_on_the_same_confidence(self):
        """用户裁定：订单侧「不确定的宁可不填」比商品侧更严格（客户信息错 ⇒ 货发错人）。"""
        payload = '{"fields": {"%s": {"value": "王秀英", "confidence": 0.70}}}'
        # ⚠️ issue #6386：商品侧原来拿 `name` 做对照，而 `name` 已不在识别字段表里
        # ⇒ 改用 `color`（仍在识别面、商品侧阈值较宽），对照关系不变。
        product = extract_fields("product", payload % "color")
        order = extract_fields("order", payload % "customer_name")
        assert next(f for f in product if f["key"] == "color")["value"] == "王秀英"
        assert order[0]["value"] is None
        assert "置信度" in order[0]["reason"]

    def test_low_confidence_field_is_dropped_with_the_threshold_in_the_reason(self):
        address = next(
            f for f in extract_fields("order", ORDER_VISION_FIXTURE)
            if f["key"] == "customer_address"
        )
        assert address["value"] is None
        assert address["reason"] == "置信度 0.55 低于订单侧阈值 0.85，宁可不填"

    def test_malformed_phone_is_never_filled(self):
        """手写单手机号一位看不清 ⇒ 宁可不填（错填 = 货发错人）。"""
        payload = '{"fields": {"customer_phone": {"value": "138 0013 800", "confidence": 0.95}}}'
        phone = extract_fields("order", payload)[1]
        assert phone["key"] == "customer_phone"
        assert phone["value"] is None
        assert phone["reason"] == "手机号「138 0013 800」不是 11 位有效号码，宁可不填"

    def test_phone_is_normalised_by_stripping_separators(self):
        payload = ('{"fields": {"customer_phone": '
                   '{"value": "+86 138-0013-8000", "confidence": 0.95}}}')
        assert extract_fields("order", payload)[1]["value"] == "13800138000"

    @pytest.mark.parametrize("raw", ["", "参", "货到付款", "138001380001"])
    def test_non_phone_garbage_never_becomes_a_phone(self, raw):
        payload = '{"fields": {"customer_phone": {"value": "%s", "confidence": 0.99}}}' % raw
        assert extract_fields("order", payload)[1]["value"] is None


# ══════════════════════════════════════════════════════════════════════════════
# 3. 逐字段 `[图片识别]` 标注
# ══════════════════════════════════════════════════════════════════════════════
class TestExtractFieldsOrderSize:
    """订单侧尺寸字段（issue #5349）：**推导链的原始输入**必须结构化到「页面能直接用」。

    判据（issue #5349 判据 3 + 「不确定的宁可不填」）：

    1. 🔴 手写单常见的 `2.8×2.4` **没写明哪个是宽哪个是高**：用户裁定 2026-12-06
       ⇒ **订单侧按「宽 × 高」默认顺序**（先宽后高）拆到两格；只有**一个数 / 越界**才留空；
    2. 值必须是**规范十进制串**（`2.80 米` → `2.8`）—— 前端数字框吃的是 `Number(value)`，
       原文带中文单位 ⇒ `NaN` ⇒ 推导链 fail-closed（页面看着"填了"、实际不推）；
    3. 读不出唯一一个数 / 超出合理量程 ⇒ 留空。

    **注入式红证**（逐条可单独变红）：把 `recognizer.py` 的 `_normalise_size` 摘掉（或让
    `_resolve` 不再调用它）⇒ 本类第 1 条的 `2.8×2.4` 会被原样填进「帘宽」⇒ 当场红；
    把归一那步改成 `return value, None` ⇒ 第 2 条的长度 / `float()` 断言红。
    """

    @staticmethod
    def _field(key: str, value, confidence: float = 0.95) -> dict:
        payload = json.dumps(
            {"fields": {key: {"value": value, "confidence": confidence}}}, ensure_ascii=False
        )
        return next(f for f in extract_fields("order", payload) if f["key"] == key)

    @pytest.mark.parametrize(
        "raw,expected_width,expected_height",
        [
            ("2.8×2.4", "2.8", "2.4"),
            ("2.8*2.4", "2.8", "2.4"),
            ("2.8 x 2.4", "2.8", "2.4"),
            ("宽高 2.8/2.4", "2.8", "2.4"),
            ("2.3×2.5", "2.3", "2.5"),
        ],
    )
    def test_undirected_pair_defaults_to_first_width_second_height(
        self, raw, expected_width, expected_height
    ):
        """没写方向的成对写法 ⇒ 按「**宽 × 高**」默认顺序拆两格（用户裁定 2026-12-06）。"""
        # 从哪一格喂进成对写法都一样：两格都按默认顺序拆开
        width = self._field("curtain_width", raw)
        height = self._field("curtain_height", raw)
        assert (width["value"], height["value"]) == (expected_width, expected_height)
        assert width["source"] == height["source"] == FIELD_MARKER

    def test_pair_with_an_out_of_range_dimension_leaves_both_empty(self):
        """成对里任一数越界 ⇒ 不套默认顺序（`28` 米不是窗帘）⇒ 两格都留空。"""
        width = self._field("curtain_width", "28×2.4")
        height = self._field("curtain_height", "28×2.4")
        assert width["value"] is None
        assert height["value"] is None

    def test_explicit_single_value_wins_over_a_pair_in_the_other_cell(self):
        payload = json.dumps({"fields": {
            "curtain_width": {"value": "2.8×2.4", "confidence": 0.95},
            "curtain_height": {"value": "2.5", "confidence": 0.95},
        }}, ensure_ascii=False)
        fields = {f["key"]: f["value"] for f in extract_fields("order", payload)}
        assert fields["curtain_width"] == "2.8"
        assert fields["curtain_height"] == "2.5"

    @pytest.mark.parametrize(
        "raw,expected",
        [
            ("2.8", "2.8"),
            ("2.80 米", "2.8"),
            ("窗宽 2.8 米", "2.8"),
            ("2.8m", "2.8"),
            ("2.4 M", "2.4"),
            ("约 2.5 米左右", "2.5"),
            ("3", "3"),
        ],
    )
    def test_size_is_normalised_to_a_plain_decimal_the_page_can_read(self, raw, expected):
        field = self._field("curtain_width", raw)
        assert field["value"] == expected
        # 判据的牙齿：前端 `Number(value)` 必须吃下它（`2.8米` 会得到 NaN ⇒ 推导链静默不跑）
        assert float(field["value"]) == float(expected)

    @pytest.mark.parametrize("raw", ["看不清", "深灰色", "货到付款"])
    def test_values_without_a_size_number_are_left_empty(self, raw):
        field = self._field("curtain_height", raw)
        assert field["value"] is None
        assert field["reason"] == f"「{raw}」里读不出尺寸数字 ⇒ 宁可不填"

    @pytest.mark.parametrize("raw", ["28", "0.05", "13800138000"])
    def test_implausible_sizes_never_become_a_curtain_dimension(self, raw):
        """`28` 米不是窗帘（漏了小数点）、`13800138000` 更不是尺寸。"""
        field = self._field("curtain_width", raw)
        assert field["value"] is None
        assert field["reason"] == f"「{raw}」不在帘宽 / 帘高的合理量程（0.2~20.0 米）内 ⇒ 宁可不填"

    def test_undirected_pair_is_split_even_at_high_confidence(self):
        """置信度再高也不影响「宽 × 高」默认拆分（拆出来是单值，不再有方向不明）。"""
        width = self._field("curtain_width", "2.8×2.4", confidence=0.99)
        height = self._field("curtain_height", "2.8×2.4", confidence=0.99)
        assert (width["value"], height["value"]) == ("2.8", "2.4")
        assert "置信度" not in (width["reason"] or "")

    def test_product_side_is_untouched_by_the_order_side_size_guard(self):
        """商品侧的 `door_width` 不套这条闸（它的门幅是**商品属性**，不是窗帘成品尺寸）。"""
        payload = '{"fields": {"door_width": {"value": "门幅2.8米", "confidence": 0.9}}}'
        # 🔴 按 key 取（issue #6386 教训）：原先写死下标 `[4]`，字段表一增删就**指错格子**，
        # 报错还会伪装成「识别回归」。锁定对象必须用 key，不许用位置。
        door_width = next(
            f for f in extract_fields("product", payload) if f["key"] == "door_width"
        )
        assert door_width["value"] == "门幅2.8米"


class TestCustomerCraftRequestsPassThrough:
    """客户写明的**工艺要求**三格（issue #5794）在内核里**原样透传**，判定在消费侧。

    用户口径：「如果用户是根据图片下单的，就需要根据图中客户要求来决定工艺规格和加工项选择了，
    **不能选错**」。分工（同 #5349）：内核只负责「抄清楚客户写了什么」；「中文 → 语义」的换算
    与「认不出就不落键」的判定都在建单页 `frontend/admin-web/src/lib/image-recognize.ts`
    （`openCountOf` / `styleOf` / `processingItemNamesOf`，25 条纯函数判据）。

    ⚠️ 所以这三格**刻意没有**形状硬闸（尺寸 / 手机号那种）：那两处的错值会直接进推导链与发货，
    而这三格进的是**勾选控件**，消费侧认不出 ⇒ 一格都不动（绝不猜一档）。
    """

    def _field(self, key: str, value, confidence: float = 0.95):
        payload = json.dumps(
            {"fields": {key: {"value": value, "confidence": confidence}}}, ensure_ascii=False
        )
        return next(f for f in extract_fields("order", payload) if f["key"] == key)

    @pytest.mark.parametrize(
        "key,raw",
        [
            ("open_count", "双开"),
            ("open_count", "2 开"),
            ("style", "双拼色"),
            ("processing_items", "韩折、定型"),
        ],
    )
    def test_customer_requests_are_passed_through_verbatim(self, key, raw):
        field = self._field(key, raw)
        assert field["value"] == raw
        assert field["source"] == FIELD_MARKER

    def test_size_pair_default_is_untouched(self):
        """反向自证：新增三格**没有**动到尺寸的「宽 × 高」默认（同一段解析代码里）。"""
        field = self._field("curtain_width", "2.8×2.4")
        assert field["value"] == "2.8"
        assert field["source"] == FIELD_MARKER


class TestMarker:
    def test_every_filled_field_carries_the_marker(self):
        for target_type, fixture in (("product", PRODUCT_VISION_FIXTURE),
                                     ("order", ORDER_VISION_FIXTURE)):
            fields = extract_fields(target_type, fixture)
            filled = [f for f in fields if f["value"]]
            empty = [f for f in fields if not f["value"]]
            assert filled, f"{target_type}: 夹具应至少预填一格"
            assert empty, f"{target_type}: 夹具应至少留空一格"
            assert {f["source"] for f in filled} == {FIELD_MARKER}
            # 留空的格子**没有**标注（标注 = 「这格是识别出来的」，空值不得冒充）
            assert {f["source"] for f in empty} == {None}
            assert all(f["reason"] for f in empty)

    def test_marker_is_the_contract_string(self):
        assert FIELD_MARKER == "[图片识别]"


# ══════════════════════════════════════════════════════════════════════════════
# 1. 内核可被页面路径独立调用
# ══════════════════════════════════════════════════════════════════════════════
class TestRecognizeKernel:
    @pytest.mark.asyncio
    async def test_recognize_runs_without_a_conversation_session(self):
        """页面路径的唯一入口：签名里**没有** session_id / 会话对象。"""
        assert "session_id" not in inspect.signature(recognize).parameters

        stub = VisionStub(PRODUCT_VISION_FIXTURE)
        with stub.install():
            result = await recognize("product", ["https://oss.example.com/a.jpg"], tenant_id=7)
        assert result == {
            "target_type": "product",
            "fields": extract_fields("product", PRODUCT_VISION_FIXTURE),
            "degraded": False,
        }

    @pytest.mark.asyncio
    async def test_recognize_normalises_urls_before_calling_vision(self):
        """CDN 重写发生在**发给 vision 之前**（与对话路径同一份规则、同一份实现）。"""
        stub = VisionStub(PRODUCT_VISION_FIXTURE)
        with patch("app.vision.pipeline.settings") as s, stub.install():
            s.IMAGE_URL_REWRITE_FROM = "https://cdn.a.com"
            s.IMAGE_URL_REWRITE_TO = "https://oss.a.com"
            await recognize("product", [
                "https://cdn.a.com/a.jpg",
                "http://bad.example.com/skip.jpg",
            ], tenant_id=7)
        content = stub.sent_content()
        assert [c["image_url"]["url"] for c in content if c["type"] == "image_url"] == [
            "https://oss.a.com/a.jpg",
        ]

    @pytest.mark.asyncio
    async def test_unknown_target_type_is_rejected(self):
        with pytest.raises(ValueError) as ei:
            await recognize("invoice", ["https://oss.example.com/a.jpg"])
        assert "invoice" in str(ei.value)

    @pytest.mark.asyncio
    async def test_no_usable_image_is_rejected(self):
        with pytest.raises(ValueError) as ei:
            await recognize("product", ["http://bad.example.com/a.jpg", ""])
        assert "图片" in str(ei.value)


class TestNoWriteBoundary:
    """**任务 6 / 验收判据 4**：识别结果只填表，提交永远是人的动作。"""

    WRITE_SEAMS = (
        "app.api.chat",
        "app.memory",
        "SessionMemory",
        "session_memory",
        "get_admin_api_client",
        "commit(",
        "db.add(",
        "INSERT INTO",
    )

    @classmethod
    def scan(cls, source: str):
        return [seam for seam in cls.WRITE_SEAMS if seam in source]

    def test_vision_package_touches_no_write_seam(self):
        hits = {}
        for path in sorted(VISION_DIR.glob("*.py")):
            found = self.scan(path.read_text(encoding="utf-8"))
            if found:
                hits[path.name] = found
        assert hits == {}

    def test_scanner_has_discriminative_power(self):
        """**注入式红证**：把一个写调用塞进内核源码，上面的断言必须变红。

        逐条证明扫描器认得出每一种写缝形态（若换掉 `WRITE_SEAMS` 或把扫描写成恒真，
        本用例先红）—— 不是"一起红"的装饰。
        """
        assert self.scan("    await SessionMemory().save_message(sid, text)\n") == ["SessionMemory"]
        assert self.scan("    await db.commit()\n") == ["commit("]
        assert self.scan("    client = get_admin_api_client()\n") == ["get_admin_api_client"]
        assert self.scan("    cur.execute('INSERT INTO products VALUES (1)')\n") == ["INSERT INTO"]
        assert self.scan("    return fields\n") == []

    @pytest.mark.asyncio
    async def test_endpoint_returns_fields_only_and_never_persists(self):
        """端点返回体**恰好**只有三个键 —— 没有 id / saved / created 之类的落库痕迹。"""
        import app.api.internal as internal_mod
        from app.api.internal import VisionRecognizeRequest, vision_recognize

        stub = VisionStub(PRODUCT_VISION_FIXTURE)
        with stub.install():
            resp = await vision_recognize(
                VisionRecognizeRequest(
                    tenant_id=7,
                    target_type="product",
                    images=["https://oss.example.com/a.jpg"],
                ),
                authorized=True,
            )
        assert resp["success"] is True
        assert set(resp["data"].keys()) == {"target_type", "fields", "degraded"}
        assert resp["data"]["degraded"] is False
        assert resp["data"]["fields"] == extract_fields("product", PRODUCT_VISION_FIXTURE)
        # 端点 handler 源码里不得出现任何写入缝
        assert self.scan(inspect.getsource(vision_recognize)) == []

    @pytest.mark.asyncio
    async def test_vision_failure_degrades_to_empty_fields_never_fabricates(self):
        stub = VisionStub(error=RuntimeError("vision down"))
        with stub.install():
            result = await recognize("order", ["https://oss.example.com/a.jpg"], tenant_id=7)
        assert result["degraded"] is True
        assert result["fields"] == []

    @pytest.mark.asyncio
    async def test_unparseable_vision_output_degrades_to_empty_fields(self):
        stub = VisionStub("抱歉，我看不清这张图片。")
        with stub.install():
            result = await recognize("order", ["https://oss.example.com/a.jpg"], tenant_id=7)
        assert result["degraded"] is True
        assert result["fields"] == []


class TestBuildMessages:
    def test_messages_carry_one_image_block_per_url_and_the_target_schema(self):
        msgs = build_messages("order", ["https://oss.example.com/a.jpg",
                                        "https://oss.example.com/b.jpg"])
        assert len(msgs) == 1
        content = msgs[0].content
        assert isinstance(content, list)
        assert [c["type"] for c in content] == ["text", "image_url", "image_url"]
        assert [c["image_url"]["url"] for c in content if c["type"] == "image_url"] == [
            "https://oss.example.com/a.jpg",
            "https://oss.example.com/b.jpg",
        ]
        prompt = content[0]["text"]
        # 订单侧字段 schema 与商品侧**不同**（不得做成「一套字段两个页面填」）
        assert "customer_phone" in prompt
        assert "door_width" not in prompt


class TestMerchantHintInVisionPrompt:
    """「补充一句」必须真进**识别**提示词（issue #9673），且只作消歧上下文。"""

    HINT = "客厅用，韩褶，遮光"

    def test_hint_is_fenced_into_the_vision_prompt(self):
        msgs = build_messages("order", ["https://oss.example.com/a.jpg"], hint=self.HINT)
        prompt = msgs[0].content[0]["text"]
        assert f"{HINT_DELIMITER_OPEN}{self.HINT}{HINT_DELIMITER_CLOSE}" in prompt
        # 只当消歧上下文：不许据此补图上没有的内容 / 不许提置信度（「不得」在提示词里加粗，故按语义段断言）
        assert "据此补图上没有的内容" in prompt
        assert "据此提高置信度" in prompt
        # 原有铁律不许被 hint 顶掉（hint 是上下文，不是第二个指令源）
        assert "只抄图上**确实写明**的内容" in prompt
        assert "宁可不填，不要猜" in prompt

    def test_no_hint_keeps_the_prompt_free_of_the_merchant_block(self):
        msgs = build_messages("order", ["https://oss.example.com/a.jpg"])
        prompt = msgs[0].content[0]["text"]
        assert HINT_DELIMITER_OPEN not in prompt
        assert "商家自己写的补充要求" not in prompt

    def test_hint_over_the_limit_is_rejected_not_truncated(self):
        with pytest.raises(ValueError) as err:
            build_messages("order", ["https://oss.example.com/a.jpg"], hint="遮" * 201)
        assert "200" in str(err.value) or "长" in str(err.value)

    def test_non_string_hint_is_rejected(self):
        with pytest.raises(ValueError):
            build_messages("order", ["https://oss.example.com/a.jpg"], hint=123)

    @pytest.mark.asyncio
    async def test_recognize_threads_the_hint_to_the_vision_prompt(self):
        stub = VisionStub('{"fields": {}}')
        with stub.install():
            await recognize("order", ["https://oss.example.com/a.jpg"], hint=self.HINT)
        prompt = stub.sent_content()[0]["text"]
        assert f"{HINT_DELIMITER_OPEN}{self.HINT}{HINT_DELIMITER_CLOSE}" in prompt

    def test_fence_delimiters_have_exactly_one_definition(self):
        """类级元守卫（铁律 8）：围栏串只许定义一处 —— 两处各写一份必然漂移。"""
        hits = sorted(
            p.name
            for p in VISION_DIR.glob("*.py")
            if "HINT_DELIMITER_OPEN =" in p.read_text(encoding="utf-8")
        )
        assert hits == ["hint.py"]


class TestLineItems:
    """多行手写单的**行级结构**（issue #9677）—— 只产出看得清的行，看不清的格留 null。"""

    PAYLOAD = """{"fields": {"customer_name": {"value": "张三", "confidence": 0.95}},
      "line_items": [
        {"name": "客厅", "quantity": "1套", "width": "2.8米", "height": "2.6米"},
        {"name": "卧室", "quantity": null, "width": "2.8×2.4", "height": null},
        {"quantity": "2套", "width": "3.0", "height": "2.7"}
      ]}"""

    def test_prompt_asks_for_line_items_only_on_the_order_target(self):
        order_prompt = build_messages("order", ["https://oss.example.com/a.jpg"])[0].content[0]["text"]
        product_prompt = build_messages("product", ["https://oss.example.com/a.jpg"])[0].content[0]["text"]
        assert '"line_items"' in order_prompt
        assert "整行不产出" in order_prompt
        assert "line_items" not in product_prompt
        # 单值字段也给「宽 × 高」默认（与行级同一口径）；商品侧没有这个语义
        assert "宽 × 高" in order_prompt
        assert "宽 × 高" not in product_prompt

    def test_rows_without_a_name_are_dropped_and_pairs_default_to_width_times_height(self):
        rows = extract_line_items("order", self.PAYLOAD)
        # 第三行没有 name（不知道在说哪套帘）⇒ 整行丢掉；
        # 第二行「2.8×2.4」没标方向 ⇒ 按「宽 × 高」默认顺序（用户裁定 2026-12-06）
        assert [r["name"] for r in rows] == ["客厅", "卧室"]
        assert rows[0] == {"name": "客厅", "quantity": "1", "width": "2.8", "height": "2.6"}
        assert rows[1] == {"name": "卧室", "quantity": None, "width": "2.8", "height": "2.4"}

    def test_non_order_targets_have_no_line_items(self):
        assert extract_line_items("product", self.PAYLOAD) == []

    @pytest.mark.asyncio
    async def test_recognize_can_include_line_items_and_defaults_to_three_keys(self):
        stub = VisionStub(self.PAYLOAD)
        with stub.install():
            with_items = await recognize(
                "order", ["https://oss.example.com/a.jpg"], include_line_items=True
            )
        assert [r["name"] for r in with_items["line_items"]] == ["客厅", "卧室"]

        stub = VisionStub(self.PAYLOAD)
        with stub.install():
            default = await recognize("order", ["https://oss.example.com/a.jpg"])
        # 默认**不加键**：`/vision/recognize` 的返回体恰好三键（既有判据）
        assert "line_items" not in default


# ══════════════════════════════════════════════════════════════════════════════════
# 发货侧 target（issue #5648）：识别「订单行 / 商品标签上的文字」
# ══════════════════════════════════════════════════════════════════════════════════


def _shipment_vision_json(**overrides) -> str:
    """固定夹具：钉住 vision 对**发货侧**那 5 格的输出（模型被换了也不会让本组失真）。"""
    fields = {
        "order_no": {"value": "ORD-20260926-0001", "confidence": 0.97, "reason": None},
        "product_name": {"value": "雪尼尔遮光窗帘", "confidence": 0.95, "reason": None},
        "quantity": {"value": "10.00 米", "confidence": 0.95, "reason": None},
        "width": {"value": "2.80 米", "confidence": 0.95, "reason": None},
        "height": {"value": "2.40 米", "confidence": 0.95, "reason": None},
    }
    fields.update(overrides)
    return json.dumps({"fields": fields}, ensure_ascii=False)


def _cell(target: str, key: str, raw_text: str) -> dict:
    table = extract_fields(target, raw_text)
    return next(c for c in table if c["key"] == key)


class TestExtractFieldsShipment:
    """发货侧字段表（issue #5648）：键名与订单行既有列**逐字同名**，缺值不猜。"""

    def test_shipment_fixture_maps_to_an_exact_field_table(self):
        table = extract_fields("shipment", _shipment_vision_json())
        assert [c["key"] for c in table] == [
            "order_no", "product_name", "quantity", "width", "height",
        ]
        assert [c["value"] for c in table] == [
            "ORD-20260926-0001", "雪尼尔遮光窗帘", "10", "2.8", "2.4",
        ]
        assert all(c["source"] == FIELD_MARKER for c in table)

    def test_shipment_quantity_must_be_a_single_positive_number(self):
        """数量硬闸（放在置信度闸**之前**）：读不出唯一一个正数 ⇒ 留空 + 给理由。"""
        for raw, why in (("10 或 12", "两个候选"), ("0", "非正"), ("-3", "非正"), ("看不清", "无数字")):
            cell = _cell("shipment", "quantity", _shipment_vision_json(
                quantity={"value": raw, "confidence": 0.99, "reason": None}))
            assert cell["value"] is None, f"「{raw}」（{why}）不得被填进实发数量"
            assert cell["source"] is None
            assert cell["reason"], "留空必须给得出理由（不编造）"

    def test_a_negative_number_is_never_read_as_a_positive_one(self):
        """🔴 同族加固（先写测试才暴露的形态）：`_SIZE_NUMBER_RE` 只认数字本体 ⇒ `-3` 会被读成 `3`，
        而「正数闸」`amount <= 0` 对它是**恒真**的。尺寸侧同一个洞（`-2.8` → `2.8`，
        量程闸 0.2~20 同样恒真）⇒ 两处一起挡。
        """
        cell = _cell("shipment", "quantity", _shipment_vision_json(
            quantity={"value": "-3", "confidence": 0.99, "reason": None}))
        assert cell["value"] is None
        assert "负" in cell["reason"]

        size = _cell("shipment", "width", _shipment_vision_json(
            width={"value": "-2.8", "confidence": 0.99, "reason": None}))
        assert size["value"] is None
        assert "负" in size["reason"]

    def test_shipment_quantity_is_normalised_to_a_plain_decimal(self):
        cell = _cell("shipment", "quantity", _shipment_vision_json(
            quantity={"value": "约 12.00 米左右", "confidence": 0.95, "reason": None}))
        assert cell["value"] == "12"

    def test_shipment_quantity_shape_gate_runs_before_the_confidence_gate(self):
        """「很自信地抄错」也要留空 —— 形状闸必须在置信度闸之前。"""
        cell = _cell("shipment", "quantity", _shipment_vision_json(
            quantity={"value": "10 或 12", "confidence": 1.0, "reason": None}))
        assert cell["value"] is None

    def test_shipment_size_does_not_take_the_order_default(self):
        """发货侧**不套**订单的「宽 × 高」默认（尺寸语义不同）：`2.8×2.4` 仍不猜顺序。"""
        cell = _cell("shipment", "width", _shipment_vision_json(
            width={"value": "2.8×2.4", "confidence": 0.99, "reason": None}))
        assert cell["value"] is None
        assert "宽" in cell["reason"] or "方向" in cell["reason"]

    def test_shipment_side_is_stricter_than_the_order_side(self):
        """同一个 0.88 的置信度：订单侧留、发货侧弃（阈值 0.90 > 0.85）。"""
        raw = _shipment_vision_json(
            order_no={"value": "ORD-1", "confidence": 0.88, "reason": None})
        cell = _cell("shipment", "order_no", raw)
        assert cell["value"] is None
        assert "0.9" in cell["reason"]

    def test_shipment_low_confidence_is_left_empty_with_a_reason(self):
        cell = _cell("shipment", "product_name", _shipment_vision_json(
            product_name={"value": "雪尼尔遮光窗帘", "confidence": 0.5, "reason": None}))
        assert cell["value"] is None
        assert cell["source"] is None
        assert "发货侧" in cell["reason"]

    def test_model_may_not_invent_a_field_outside_the_schema(self):
        """模型多给的键一律丢弃（字段面是**固定**的整张表，不是"识别到什么返回什么"）。"""
        raw = json.dumps({"fields": {
            "order_no": {"value": "ORD-1", "confidence": 0.97, "reason": None},
            "qty": {"value": "999", "confidence": 1.0, "reason": None},
        }}, ensure_ascii=False)
        assert [c["key"] for c in extract_fields("shipment", raw)] == [
            "order_no", "product_name", "quantity", "width", "height",
        ]

    def test_build_messages_carries_the_shipment_schema(self):
        msgs = build_messages("shipment", ["https://cdn/label.jpg"])
        text = msgs[0].content[0]["text"]
        for key in ("order_no", "product_name", "quantity", "width", "height"):
            assert key in text


# ══════════════════════════════════════════════════════════════════════════════
# 「参考」字段（issue #6529）：图上读到、但**没采纳**的原文 —— 只用于查目录 / 展示
# ══════════════════════════════════════════════════════════════════════════════
class TestReferenceOnlyFields:
    """订单侧明细低置信度时**不丢原文**：商家要据此听到「图上写的型号在目录里查不到」。

    背景（用户 2026-10-08 实证）：同一张手写单，生意管家会话说得出「型号在店里查不到」，
    建单页却只有一句「商品明细：未识别」—— 因为内核把 0.75 的原文连值带字一起丢了，
    页面连「拿什么去查目录」都没有。

    红证（注入式，两条各自会红）：
    ① 把 `recognizer._resolve` 里那段 `REFERENCE_KEYS` 分支改回 `return None, gate_reason, None`
       ⇒ `test_low_confidence_items_keeps_the_text_as_reference` 红；
    ② 把置信度闸整段删掉（低置信度也采纳为 `value`）⇒ `test_accepted_items_carries_no_reference`
       与 `test_undeclared_keys_never_carry_a_reference` 的「值必须为空」红。
    """

    def _cell(self, key: str, value: str, confidence: float) -> dict:
        raw = json.dumps(
            {"fields": {key: {"value": value, "confidence": confidence}}}, ensure_ascii=False
        )
        return next(f for f in extract_fields("order", raw) if f["key"] == key)

    def test_low_confidence_items_keeps_the_text_as_reference(self):
        cell = self._cell("items", "2698-11、C31", 0.75)
        assert cell["value"] is None
        assert cell["source"] is None
        assert cell["reference"] == "2698-11、C31"
        assert cell["reason"] == "置信度 0.75 低于订单侧阈值 0.85，宁可不填"

    def test_accepted_items_carries_no_reference(self):
        """达到阈值 ⇒ 正常采纳为值，**不带** reference（它不是第二个值）。"""
        cell = self._cell("items", "雪尼尔遮光窗帘", 0.9)
        assert cell["value"] == "雪尼尔遮光窗帘"
        assert cell["source"] == FIELD_MARKER
        assert cell["reference"] is None

    @pytest.mark.parametrize(
        "key,value",
        [
            ("customer_name", "王秀英"),
            ("customer_address", "杭州市余杭区某小区"),
            ("curtain_width", "2.8"),
            ("quantity", "3 套"),
        ],
    )
    def test_undeclared_keys_never_carry_a_reference(self, key, value):
        """类级（铁律 8）：**没登记**的键低于阈值时连原文都不给。

        它们直接进单据与推导链（错填 = 货发错人 / 米数错），没有「只用来查目录」这个安全出口。
        """
        cell = self._cell(key, value, 0.55)
        assert cell["value"] is None
        assert cell["reference"] is None

    def test_declaration_matches_the_field_table(self):
        """登记表 ⇄ 字段表：声明了的键必须真实存在（否则是死声明，永远不会有行为）。"""
        for target, keys in REFERENCE_KEYS.items():
            assert set(keys) <= {f.key for f in TARGET_FIELDS[target]}


# ══════════════════════════════════════════════════════════════════════════════
# 批次侧：批次号的**形状硬闸**（issue #8210）
# ══════════════════════════════════════════════════════════════════════════════
def batch_cell(value, confidence=0.95, reason=None):
    """跑一遍**真** `extract_fields`（不直接调私有函数），把批次号那一格取出来。"""
    payload = json.dumps({"fields": {"batch_no": {
        "value": value, "confidence": confidence, "reason": reason}}})
    return extract_fields("batch", payload)[0]


class TestBatchNoHardGate:
    """批次号形状硬闸（放在置信度闸**之前** —— 与手机号 / 尺寸 / 实发数量同族）。

    为什么必须有这道闸：`PC-20261031-0001` 的每一段都是**定长定形**的。
    一个「很自信地抄错」的批次号（漏一段流水 / 少一位日期 / 抄成旧系统号）如果放行，
    下游会**定位不到批次**（搜出来 0 行）——工人只会觉得「系统坏了」，错误被当成正常；
    更糟的是「恰好命中另一个批次」，那会**改错那一卷布的账**。
    """

    def test_lowercase_and_spaces_are_normalised_then_accepted(self):
        # 标签印的是大写；模型偶尔回小写 / 带空格 ⇒ 归一成规范形态再采纳（不猜、不改数字）
        cell = batch_cell("pc-2026 1031-0001")
        assert cell["value"] == "PC-20261031-0001"
        assert cell["source"] == FIELD_MARKER
        assert cell["reason"] is None

    @pytest.mark.parametrize(
        "raw",
        [
            "PC-2026-001",          # 日期段少两位
            "PC-20261031-1",        # 流水段少三位
            "20261031-0001",        # 丢了 PC- 前缀
            "PC202610310001",       # 没有分隔符
            "批次A12",              # 旧系统批次号 / 手写标记（不是本系统号）
            "PC-20261331-0001",     # 日期本身非法（13 月）—— 形态过闸但日期不成立
        ],
    )
    def test_bad_shape_is_left_empty_with_an_actionable_reason(self, raw):
        cell = batch_cell(raw)
        assert cell["value"] is None
        assert cell["source"] is None
        # 理由必须**可行动**（说清是什么形态、让人去手输）—— 空理由等于让工人猜
        assert "PC-" in (cell["reason"] or "")
        assert "手输" in (cell["reason"] or "")

    def test_confidence_below_threshold_is_left_empty(self):
        cell = batch_cell("PC-20261031-0001", confidence=0.85)
        assert cell["value"] is None
        assert "阈值" in (cell["reason"] or "")

    def test_reference_is_never_carried_for_batch_no(self):
        """批次号不进 `REFERENCE_KEYS`：它唯一的消费方是「定位批次」，原文带出去没有安全出口
        （与订单 `items` 的「只用来查目录 + 商家点选」不同）。"""
        cell = batch_cell("PC-2026-001", confidence=0.95)
        assert cell["reference"] is None
