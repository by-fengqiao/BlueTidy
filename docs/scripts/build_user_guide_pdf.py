from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "output" / "pdf" / "BlueTidy-0.2.0-使用指南.pdf"
LOGO = ROOT / "apps" / "desktop" / "src" / "assets" / "bluetidy-logo.png"

pdfmetrics.registerFont(TTFont("YaHei", r"C:\Windows\Fonts\msyh.ttc", subfontIndex=0))
pdfmetrics.registerFont(TTFont("YaHeiBold", r"C:\Windows\Fonts\msyhbd.ttc", subfontIndex=0))

BLUE = colors.HexColor("#147CFF")
DEEP = colors.HexColor("#0C2A52")
MINT = colors.HexColor("#57E2B8")
PAPER = colors.HexColor("#F3F8FC")
LINE = colors.HexColor("#B7CADB")
MUTED = colors.HexColor("#52677C")

styles = getSampleStyleSheet()
styles.add(ParagraphStyle(name="CNTitle", fontName="YaHeiBold", fontSize=25, leading=33, textColor=DEEP, alignment=TA_CENTER, spaceAfter=8))
styles.add(ParagraphStyle(name="CNSubtitle", fontName="YaHei", fontSize=10.5, leading=17, textColor=MUTED, alignment=TA_CENTER))
styles.add(ParagraphStyle(name="CNH1", fontName="YaHeiBold", fontSize=18, leading=25, textColor=DEEP, spaceBefore=8, spaceAfter=10))
styles.add(ParagraphStyle(name="CNH2", fontName="YaHeiBold", fontSize=12.5, leading=19, textColor=BLUE, spaceBefore=8, spaceAfter=5))
styles.add(ParagraphStyle(name="CNBody", fontName="YaHei", fontSize=9.5, leading=16, textColor=colors.HexColor("#1C344E"), spaceAfter=5))
styles.add(ParagraphStyle(name="CNBullet", fontName="YaHei", fontSize=9.3, leading=15.5, leftIndent=13, firstLineIndent=-9, bulletIndent=2, textColor=colors.HexColor("#1C344E"), spaceAfter=3))
styles.add(ParagraphStyle(name="CNSmall", fontName="YaHei", fontSize=8.2, leading=13, textColor=MUTED))


def footer(canvas, doc):
    canvas.saveState()
    canvas.setStrokeColor(LINE)
    canvas.line(18 * mm, 14 * mm, 192 * mm, 14 * mm)
    canvas.setFont("YaHei", 7.5)
    canvas.setFillColor(MUTED)
    canvas.drawString(18 * mm, 9 * mm, "BlueTidy 0.2.0 Preview · Windows 空间治理与可回滚迁移")
    canvas.drawRightString(192 * mm, 9 * mm, f"第 {doc.page} 页")
    canvas.restoreState()


def bullet(text):
    return Paragraph(f"• {text}", styles["CNBullet"])


doc = SimpleDocTemplate(str(OUTPUT), pagesize=A4, rightMargin=18 * mm, leftMargin=18 * mm, topMargin=18 * mm, bottomMargin=19 * mm, title="BlueTidy 0.2.0 使用指南", author="BlueTidy")
story = []
story.append(Spacer(1, 12 * mm))
story.append(Image(str(LOGO), width=48 * mm, height=48 * mm))
story[-1].hAlign = "CENTER"
story.append(Spacer(1, 4 * mm))
story.append(Paragraph("BlueTidy 0.2.0 使用指南", styles["CNTitle"]))
story.append(Paragraph("先看清空间，再安全处理。", styles["CNSubtitle"]))
story.append(Spacer(1, 10 * mm))

cards = [
    ["文件夹模式", "建立完整目录树，比较实际占用与逻辑大小，查看矩形图和扫描变化。"],
    ["应用模式", "识别多来源软件资产，评估迁移边界并生成可解释计划。"],
    ["事务安全", "跨盘复制完成后校验，失败保留源目录，已提交迁移可回滚。"],
]
table = Table([[Paragraph(f"<b>{a}</b>", styles["CNBody"]), Paragraph(b, styles["CNBody"])] for a, b in cards], colWidths=[36 * mm, 126 * mm], hAlign="CENTER")
table.setStyle(TableStyle([("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#DCEEFF")), ("BACKGROUND", (1, 0), (1, -1), PAPER), ("BOX", (0, 0), (-1, -1), 1, LINE), ("INNERGRID", (0, 0), (-1, -1), 0.5, LINE), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 8), ("RIGHTPADDING", (0, 0), (-1, -1), 8), ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8)]))
story.append(table)
story.append(Spacer(1, 10 * mm))
story.append(Paragraph("Preview 说明", styles["CNH2"]))
story.append(Paragraph("本版本已加强扫描完整度和迁移校验，但正式公开发布仍需要代码签名、自动更新端点、独立设备兼容性测试和第三方安全审计。不要将本工具理解为能够迁移任意 Windows 应用。", styles["CNBody"]))

story.append(PageBreak())
story.append(Paragraph("1. 文件夹模式", styles["CNH1"]))
story.append(Paragraph("选择扫描范围", styles["CNH2"]))
for text in ["可以选择磁盘根目录，也可以选择 Downloads、Documents、AppData 中的具体目录。", "扫描期间会显示当前路径、文件数、目录数、实际占用和不可读取项目数。", "需要停止时点击取消扫描；取消后的结果会明确标记为不完整。"]:
    story.append(bullet(text))
story.append(Paragraph("理解扫描结果", styles["CNH2"]))
for text in ["实际占用反映 Windows 为文件分配的磁盘空间，默认用于排行。", "逻辑大小是文件内容长度，压缩文件和稀疏文件可能与实际占用不同。", "扫描完整度为“部分受限”时，展开问题清单确认哪些目录因权限没有统计。"]:
    story.append(bullet(text))
story.append(Paragraph("找到空间来源", styles["CNH2"]))
for text in ["目录树每一级按实际占用从大到小排列，展开节点不会再次扫描磁盘。", "矩形图用面积表示当前目录的大项目，点击文件夹可以选中并进入迁移判断。", "使用名称或路径筛选快速缩小当前层级结果；需要留档时导出 CSV。", "同一路径点击重新扫描后，会显示与上一次扫描相比增长或缩小的项目。"]:
    story.append(bullet(text))

story.append(PageBreak())
story.append(Paragraph("2. 迁移与回滚", styles["CNH1"]))
story.append(Paragraph("迁移前", styles["CNH2"]))
for text in ["只迁移当前用户目录中的具体数据文件夹，不迁移整个用户目录或整个 AppData。", "关闭相关应用。检测到疑似运行进程时，BlueTidy 会阻断执行。", "处理目标空间、系统路径、权限、已有目标目录和重解析点等阻断项。"]:
    story.append(bullet(text))
story.append(Paragraph("迁移过程", styles["CNH2"]))
for text in ["同盘迁移优先使用原子重命名；跨盘迁移先复制再校验。", "跨盘复制会核对文件数、目录数和总字节，校验通过前不会删除源目录。", "文件时间戳和权限会尽量保留；源目录中的联接或符号链接会阻断迁移。", "创建原路径目录联接失败时，BlueTidy 会尝试自动恢复。"]:
    story.append(bullet(text))
story.append(Paragraph("回滚", styles["CNH2"]))
for text in ["在事务中心选择已提交事务并关闭相关程序。", "回滚前会确认原路径确实是重解析点，并且解析后指向事务记录的目标。", "如果目标目录新增了联接或符号链接，回滚会阻断并要求人工处理。"]:
    story.append(bullet(text))

story.append(PageBreak())
story.append(Paragraph("3. 应用治理、清理与 AI", styles["CNH1"]))
story.append(Paragraph("应用模式", styles["CNH2"]))
for text in ["资产库综合注册表、开始菜单、winget、Scoop、Steam、Epic、Xbox 和 MSIX 等来源。", "Windows Store、驱动、服务、系统组件和缺少可信安装位置的软件不会冒险迁移。", "迁移完成后先启动应用验证。目录迁移成功不等于应用的全部注册信息已经改变。"]:
    story.append(bullet(text))
story.append(Paragraph("安全清理", styles["CNH2"]))
for text in ["缓存、日志和临时目录采用白名单识别。", "文档、示例和离线帮助默认不选，并优先进入 Windows 回收站。", "语言包目前只分析，不自动删除；无法确认当前语言和回退语言时不会给出删除操作。", "清理会跳过目录联接和符号链接，避免越过软件目录边界。"]:
    story.append(bullet(text))
story.append(Paragraph("TidyPilot 与隐私", styles["CNH2"]))
for text in ["未配置 API 时使用本地规则；配置 OpenAI 兼容接口后才会联网。", "AI 用于解释元数据、风险和下一步，不读取文件内容。", "AI 不能绕过本地阻断规则，也不能自行授权迁移或删除。"]:
    story.append(bullet(text))
story.append(Spacer(1, 8 * mm))
notice = Table([[Paragraph("安全原则", styles["CNH2"]), Paragraph("看到受限目录、运行中程序、联接目标异常或容量校验失败时，先停止操作并保留源数据。不要为了完成迁移而绕过阻断规则。", styles["CNBody"])]], colWidths=[32 * mm, 130 * mm])
notice.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#FFF3C8")), ("BOX", (0, 0), (-1, -1), 1.2, colors.HexColor("#E3A919")), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9), ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8)]))
story.append(notice)

OUTPUT.parent.mkdir(parents=True, exist_ok=True)
doc.build(story, onFirstPage=footer, onLaterPages=footer)
print(OUTPUT)
