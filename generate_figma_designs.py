from pathlib import Path
from html import escape

OUT = Path(__file__).parent / "figma-designs"
OUT.mkdir(exist_ok=True)

C = {
    "bg": "#0B0D10", "panel": "#11151A", "panel2": "#171C22", "card": "#1A2027",
    "line": "#29313A", "line2": "#35404B", "text": "#F2F5F7", "muted": "#929DA8",
    "dim": "#5F6B77", "accent": "#C3F584", "accent2": "#9BD75B", "accentText": "#17210F",
    "purple": "#A78BFA", "blue": "#73A7FF", "red": "#FF8E8E", "orange": "#F6C177",
}

class SVG:
    def __init__(self, title, w=1440, h=900):
        self.title, self.w, self.h = title, w, h
        self.parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">',
                      f'<title>{escape(title)}</title>',
                      '<defs><filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="18" flood-color="#000000" flood-opacity="0.28"/></filter><filter id="blur"><feGaussianBlur stdDeviation="12"/></filter><linearGradient id="poster" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#263C32"/><stop offset="1" stop-color="#0F1715"/></linearGradient><linearGradient id="glow" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#C3F584"/><stop offset="1" stop-color="#73A7FF"/></linearGradient><pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#252C33"/></pattern></defs>']
        self.rect(0, 0, w, h, C["bg"])
    def rect(self, x, y, w, h, fill, rx=0, stroke=None, sw=1, dash=None, opacity=None, filter=None):
        a = f' x="{x}" y="{y}" width="{w}" height="{h}" fill="{fill}"'
        if rx: a += f' rx="{rx}"'
        if stroke: a += f' stroke="{stroke}" stroke-width="{sw}"'
        if dash: a += ' stroke-dasharray="6 6"'
        if opacity is not None: a += f' opacity="{opacity}"'
        if filter: a += f' filter="url(#{filter})"'
        self.parts.append(f'<rect{a}/>')
    def text(self, x, y, s, size=14, fill=None, weight=400, anchor=None, opacity=None, family="Inter, Microsoft YaHei, PingFang SC, sans-serif", spacing=None):
        a = f' x="{x}" y="{y}" font-family="{family}" font-size="{size}" font-weight="{weight}" fill="{fill or C["text"]}"'
        if anchor: a += f' text-anchor="{anchor}"'
        if opacity is not None: a += f' opacity="{opacity}"'
        if spacing is not None: a += f' letter-spacing="{spacing}"'
        self.parts.append(f'<text{a}>{escape(str(s))}</text>')
    def line(self, x1, y1, x2, y2, stroke=None, sw=1, dash=None):
        a = f' x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{stroke or C["line"]}" stroke-width="{sw}"'
        if dash: a += ' stroke-dasharray="5 5"'
        self.parts.append(f'<line{a}/>')
    def circle(self, cx, cy, r, fill, stroke=None, sw=1, opacity=None):
        a = f' cx="{cx}" cy="{cy}" r="{r}" fill="{fill}"'
        if stroke: a += f' stroke="{stroke}" stroke-width="{sw}"'
        if opacity is not None: a += f' opacity="{opacity}"'
        self.parts.append(f'<circle{a}/>')
    def path(self, d, fill="none", stroke=None, sw=1, opacity=None):
        a = f' d="{d}" fill="{fill}"'
        if stroke: a += f' stroke="{stroke}" stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round"'
        if opacity is not None: a += f' opacity="{opacity}"'
        self.parts.append(f'<path{a}/>')
    def pill(self, x, y, w, label, fill=None, color=None, stroke=None, size=12, h=28, weight=500):
        self.rect(x, y, w, h, fill or C["panel2"], h/2, stroke)
        self.text(x+w/2, y+h/2+size*0.35, label, size, color or C["muted"], weight, "middle")
    def button(self, x, y, w, label, primary=False, h=38, size=13, disabled=False):
        fill = C["accent"] if primary else C["panel2"]
        color = C["accentText"] if primary else C["text"]
        if disabled: fill, color = C["line"], C["dim"]
        self.rect(x, y, w, h, fill, 9, None if primary else C["line"])
        self.text(x+w/2, y+h/2+size*0.35, label, size, color, 600, "middle")
    def avatar(self, x, y, label="N", fill=None):
        self.circle(x, y, 14, fill or C["accent"])
        self.text(x, y+4, label, 12, C["accentText"], 700, "middle")
    def save(self, filename):
        self.parts.append('</svg>')
        path = OUT / filename
        path.write_text('\n'.join(self.parts), encoding='utf-8')
        return path

def logo(s, x=24, y=34):
    s.rect(x, y-18, 26, 26, C["accent"], 8)
    s.path(f'M{x+7} {y-5} L{x+12} {y-10} L{x+17} {y-5} L{x+22} {y-10}', stroke=C["accentText"], sw=2)
    s.text(x+38, y+2, "mylovart", 19, C["text"], 700, spacing=1.5)

def topbar(s, project="未命名项目", back=False):
    s.rect(0, 0, 1440, 64, C["panel"])
    s.line(0, 64, 1440, 64)
    if back:
        s.text(24, 39, "‹", 30, C["muted"], 400)
        s.text(54, 38, project, 15, C["text"], 600)
        s.pill(220, 19, 72, "已保存", C["panel2"], C["muted"], C["line"], 11, 26)
    else:
        logo(s)
    s.circle(1302, 32, 4, C["accent"])
    s.text(1315, 37, "本地工作区", 12, C["muted"])
    s.avatar(1400, 32, "J", "#2E3942")

def bottom_toolbar(s, active="选择"):
    x, y, w = 700, 824, 560
    s.rect(x, y, w, 52, C["panel2"], 14, C["line2"], filter="shadow")
    items = [("选择", 42), ("拖动", 42), ("＋ 出图", 66), ("上传", 42), ("撤销", 42), ("重做", 42), ("显示全部", 66), ("100%", 50)]
    cx = x+14
    for label, iw in items:
        if label == active:
            s.rect(cx-5, y+8, iw+10, 36, "#2A3525", 8)
        s.text(cx+iw/2, y+32, label, 12, C["accent"] if label == active else C["muted"], 500, "middle")
        cx += iw+12

def composer(s, running=False, reference=False):
    s.rect(16, 758, 368, 118, C["panel2"], 14, C["line2"])
    if reference:
        s.pill(32, 772, 126, "▧  山野咖啡.png", "#273228", C["accent"], "#40513C", 11, 26)
    s.text(32, 822 if reference else 796, "描述你的想法，或引用画布图片…", 13, C["dim"])
    s.text(32, 850, "＋", 22, C["muted"])
    s.text(58, 849, "上传", 12, C["muted"])
    s.text(254, 849, "Enter 发送", 11, C["dim"])
    s.circle(354, 842, 16, C["orange"] if running else C["accent"])
    s.text(354, 847, "■" if running else "↑", 13, C["accentText"], 700, "middle")

def conversation_header(s, title="设计对话"):
    s.rect(0, 64, 400, 836, C["panel"])
    s.line(400, 64, 400, 900)
    s.text(20, 100, title, 15, C["text"], 600)
    s.pill(304, 80, 76, "Agent", "#242D22", C["accent"], "#3A4934", 11, 26)
    s.line(16, 122, 384, 122)

def canvas_bg(s):
    s.rect(400, 64, 1040, 836, C["bg"])
    s.rect(400, 64, 1040, 836, "url(#grid)")
    s.pill(1260, 84, 144, "∞  无限画布", C["panel2"], C["muted"], C["line"], 11, 30)

def user_msg(s, y, text, ref=False):
    w = 320
    s.rect(52, y, w, 62 if not ref else 92, "#20262D", 12)
    s.text(68, y+26, text, 13, C["text"])
    if ref:
        s.pill(68, y+46, 136, "▧  山野咖啡.png", "#2B3530", C["accent"], None, 11, 26)
    s.text(354, y+78 if not ref else y+108, "你", 11, C["dim"], 500, "end")

def agent_label(s, y):
    s.avatar(30, y-4, "N")
    s.text(54, y, "mylovart Agent", 12, C["muted"], 600)

def poster(s, x, y, w=340, h=420, selected=False):
    s.rect(x, y, w, h, "url(#poster)", 4, C["accent"] if selected else C["line2"], 2 if selected else 1, filter="shadow")
    s.circle(x+w*0.78, y+h*0.22, w*0.26, "#C3F584", opacity=0.08)
    s.circle(x+w*0.78, y+h*0.22, w*0.16, "#C3F584", opacity=0.10)
    s.text(x+28, y+44, "SHANYE COFFEE", 11, "#B8C7BC", 600, spacing=2)
    s.text(x+28, y+102, "山野", 46, "#F2F0DF", 700)
    s.text(x+28, y+152, "咖啡", 46, "#F2F0DF", 700)
    s.text(x+30, y+184, "开业限定 · 山野见", 15, "#C3F584", 500)
    # abstract coffee cup and landscape
    s.path(f'M{x+35} {y+h-96} Q{x+w/2} {y+h-160} {x+w-30} {y+h-102} L{x+w-30} {y+h-28} L{x+35} {y+h-28} Z', fill="#1B2A22")
    s.rect(x+w*0.53, y+h*0.54, w*0.28, h*0.24, "#D9D2B8", 10)
    s.path(f'M{x+w*0.81} {y+h*0.59} C{x+w*0.98} {y+h*0.57} {x+w*0.98} {y+h*0.72} {x+w*0.81} {y+h*0.70}', stroke="#D9D2B8", sw=10)
    s.path(f'M{x+w*0.61} {y+h*0.51} C{x+w*0.56} {y+h*0.45} {x+w*0.68} {y+h*0.43} {x+w*0.63} {y+h*0.37}', stroke="#D9D2B8", sw=3, opacity=0.65)
    s.text(x+28, y+h-38, "12.18  /  08:30—22:00", 12, "#D9D2B8", 500)
    if selected:
        for px, py in [(x,y),(x+w,y),(x,y+h),(x+w,y+h)]:
            s.rect(px-4, py-4, 8, 8, C["accent"], 1)

def thumbnail(s, x, y, w, h, variant=0):
    fills = ["#25372F", "#2C273A", "#343024"]
    s.rect(x, y, w, h, fills[variant%3], 12)
    s.circle(x+w*0.72, y+h*0.28, w*0.16, [C["accent"], C["purple"], C["orange"]][variant%3], opacity=0.35)
    s.path(f'M{x+16} {y+h-42} Q{x+w*0.4} {y+h*0.4} {x+w-16} {y+h-54} L{x+w-16} {y+h-16} L{x+16} {y+h-16} Z', fill="#151B19", opacity=0.8)
    s.text(x+18, y+38, ["山野咖啡", "城市明信片", "橘猫水彩"][variant%3], 22 if w>250 else 18, C["text"], 700)
    s.text(x+18, y+62, ["开业海报 / 3:4", "苏州博物馆 / 16:9", "参考图练习 / 1:1"][variant%3], 11, C["muted"])

# 01 Project list
s = SVG("01 项目列表")
topbar(s)
s.text(64, 118, "今天想设计什么？", 34, C["text"], 700)
s.text(64, 150, "说一句需求，创建一个新的图像设计项目。", 15, C["muted"])
s.rect(64, 184, 1312, 112, C["panel2"], 18, C["line2"], filter="shadow")
s.text(94, 229, "例如：帮我设计一张咖啡店开业海报，自然、克制、有质感", 17, C["dim"])
s.pill(94, 250, 92, "✦  Agent 模式", "#263121", C["accent"], None, 11, 28)
s.button(1244, 220, 100, "创建项目  ↑", True, 46, 13)
s.text(64, 348, "最近项目", 18, C["text"], 600)
s.text(1376, 348, "查看全部  →", 12, C["muted"], 500, "end")
for i, x in enumerate([64, 500, 936]):
    thumbnail(s, x, 382, 408, 248, i)
    s.text(x, 662, ["山野咖啡开业海报", "苏州博物馆明信片", "橘猫水彩实验"][i], 15, C["text"], 600)
    s.text(x, 688, ["刚刚编辑 · 6 张图片", "昨天编辑 · 4 张图片", "3 天前编辑 · 8 张图片"][i], 12, C["muted"])
    s.circle(x+378, 654, 16, C["panel2"], C["line"])
    s.text(x+378, 659, "···", 14, C["muted"], 600, "middle")
s.pill(64, 794, 110, "3 个项目", C["panel2"], C["muted"], C["line"], 11, 28)
s.text(1376, 814, "自动保存在本机", 11, C["dim"], 400, "end")
s.save("01-projects.svg")

# 02 Agent empty workspace
s = SVG("02 Agent 空状态")
topbar(s, "新的图像设计项目", True)
conversation_header(s)
agent_label(s, 168)
s.text(20, 220, "从一句想法开始", 26, C["text"], 700)
s.text(20, 252, "我可以帮你出图、改图，也能先查资料再设计。", 13, C["muted"])
for i, (title, sub) in enumerate([("设计一张品牌海报", "告诉我用途、风格和必须出现的文字"), ("把一张图改成新风格", "上传或引用画布图片，再描述变化"), ("一次做一组尺寸延展", "例如横版、方版和竖版各一张")]):
    y = 294+i*108
    s.rect(16, y, 368, 88, C["panel2"], 12, C["line"])
    s.circle(44, y+28, 12, "#263121")
    s.text(44, y+33, "✦", 13, C["accent"], 600, "middle")
    s.text(68, y+32, title, 14, C["text"], 600)
    s.text(28, y+62, sub, 12, C["muted"])
composer(s)
canvas_bg(s)
s.circle(920, 388, 40, C["panel2"], C["line2"])
s.text(920, 399, "✦", 30, C["accent"], 500, "middle")
s.text(920, 458, "画布还是空的", 20, C["text"], 600, "middle")
s.text(920, 490, "在左侧描述需求，或使用下方「出图」直接开始", 13, C["muted"], 400, "middle")
s.pill(830, 524, 180, "拖入或粘贴图片也可以", C["panel2"], C["muted"], C["line"], 11, 30)
bottom_toolbar(s)
s.save("02-agent-empty.svg")

# 03 Agent questions + generation
s = SVG("03 Agent 提问与生成")
topbar(s, "山野咖啡开业海报", True)
conversation_header(s)
user_msg(s, 146, "帮我设计一张咖啡店开业海报")
agent_label(s, 252)
s.text(20, 282, "为了让文案和尺寸更准确，先确认 3 个问题。", 12, C["muted"])
s.rect(16, 304, 368, 334, C["panel2"], 14, C["line2"])
s.text(32, 334, "完善设计方向", 15, C["text"], 600)
s.pill(310, 316, 50, "1 / 3", C["card"], C["muted"], None, 11, 24)
questions = [("海报上要出现什么店名？", ["山野咖啡", "自己填"]), ("偏爱哪种视觉风格？", ["自然极简", "复古插画", "自己填"]), ("主要用于哪里？", ["社交媒体 · 3:4", "线下印刷 · 2:3"])]
y = 366
for qi, (q, opts) in enumerate(questions):
    s.text(32, y, f"{qi+1}. {q}", 12, C["text"], 600)
    ox = 32
    for oi, opt in enumerate(opts):
        ow = [104, 104, 86][oi] if qi == 2 else (104 if oi == 0 else 82)
        selected = (qi == 0 and oi == 0) or (qi == 1 and oi == 0)
        s.pill(ox, y+12, ow, opt, "#2A3726" if selected else C["card"], C["accent"] if selected else C["muted"], "#4A6140" if selected else C["line"], 11, 28)
        ox += ow+8
    y += 82
s.button(32, 580, 74, "跳过", False, 36, 12)
s.button(276, 580, 84, "提交", False, 36, 12, True)
composer(s, reference=False)
canvas_bg(s)
s.rect(450, 88, 360, 40, "#302A1D", 10, "#5B4D2B")
s.text(466, 113, "回答已提交，Agent 将按所选方向继续。", 12, C["orange"])
poster(s, 720, 200, 340, 420)
s.pill(720, 638, 150, "山野咖啡 · 1024×1536", C["panel2"], C["muted"], C["line"], 11, 28)
s.rect(1110, 242, 250, 332, C["panel2"], 6, C["line2"], dash=True)
s.circle(1235, 374, 22, C["card"])
s.text(1235, 382, "✦", 21, C["accent"], 500, "middle")
s.text(1235, 426, "生成中 · 18 秒", 13, C["muted"], 500, "middle")
s.text(1235, 456, "横版延展 · 16:9", 11, C["dim"], 400, "middle")
s.text(1110, 600, "正在生成图片", 12, C["muted"])
bottom_toolbar(s)
s.save("03-agent-questions.svg")

# 04 Direct generation
s = SVG("04 直接出图与设置")
topbar(s, "直接出图", True)
conversation_header(s)
agent_label(s, 164)
s.text(20, 202, "也可以不走对话，直接在画布上放占位框。", 13, C["muted"])
s.rect(16, 232, 368, 124, C["panel2"], 12, C["line"])
s.text(32, 262, "直接出图", 14, C["text"], 600)
s.text(32, 292, "填写提示词，选择质量、比例和数量。", 12, C["muted"])
s.text(32, 320, "生成结果会自动避让已有图片。", 12, C["muted"])
composer(s)
canvas_bg(s)
s.rect(570, 152, 420, 420, C["panel2"], 8, C["accent"], 2, dash=True)
s.circle(780, 324, 34, C["card"])
s.text(780, 336, "＋", 30, C["accent"], 400, "middle")
s.text(780, 392, "新图像 · 3:4", 16, C["text"], 600, "middle")
s.text(780, 422, "在下方填写提示词并生成", 12, C["muted"], 400, "middle")
s.rect(530, 596, 610, 176, C["panel2"], 14, C["line2"], filter="shadow")
s.pill(548, 612, 96, "＋ 添加参考图", C["card"], C["muted"], C["line"], 11, 28)
s.text(548, 668, "自然极简的咖啡品牌海报，奶油白与深绿色…", 13, C["text"])
s.line(548, 690, 1120, 690)
s.button(548, 710, 92, "⚙  设置", False, 40, 12)
s.text(668, 735, "高质量 · 3:4 · 1 张", 12, C["muted"])
s.button(1004, 710, 114, "✦  生成", True, 40, 13)
s.rect(1058, 320, 310, 254, C["panel2"], 14, C["line2"], filter="shadow")
s.text(1078, 350, "生成设置", 14, C["text"], 600)
s.text(1078, 388, "质量", 12, C["muted"])
for i, q in enumerate(["自动", "低", "中", "高"]):
    s.pill(1138+i*50, 366, 44, q, "#2C3926" if q=="高" else C["card"], C["accent"] if q=="高" else C["muted"], None, 11, 28)
s.text(1078, 432, "比例", 12, C["muted"])
s.pill(1138, 410, 70, "3:4  ⌄", C["card"], C["text"], C["line"], 11, 28)
s.text(1078, 476, "数量", 12, C["muted"])
s.pill(1138, 454, 112, "－   1   ＋", C["card"], C["text"], C["line"], 11, 28)
s.text(1078, 528, "一次最多生成 4 张", 11, C["dim"])
bottom_toolbar(s, "＋ 出图")
s.save("04-direct-generation.svg")

# 05 Image editing
s = SVG("05 图片选中与编辑")
topbar(s, "山野咖啡开业海报", True)
conversation_header(s)
user_msg(s, 146, "把背景换成夜晚，其余保持不变", True)
agent_label(s, 294)
s.text(20, 324, "我会使用快捷编辑，保留店铺、文字和构图。", 12, C["muted"])
s.rect(16, 350, 368, 74, C["panel2"], 12, C["line"])
s.circle(38, 378, 5, C["accent"])
s.text(54, 383, "正在编辑图片", 13, C["text"], 500)
s.text(54, 405, "结果会作为新图放在原图右侧", 11, C["dim"])
composer(s, True, True)
canvas_bg(s)
s.rect(606, 128, 698, 52, C["panel2"], 12, C["line2"], filter="shadow")
edit_items = ["快捷编辑", "扩图改比例", "去背景", "裁剪", "翻转旋转", "画同款", "下载"]
ex = 624
for i, label in enumerate(edit_items):
    ew = [74,86,62,46,74,60,46][i]
    if i == 0: s.rect(ex-6, 136, ew+12, 36, "#2B3826", 8)
    s.text(ex+ew/2, 159, label, 11, C["accent"] if i==0 else C["muted"], 500, "middle")
    ex += ew+12
poster(s, 650, 224, 340, 420, True)
s.pill(650, 660, 158, "山野咖啡 · 1024×1536", C["panel2"], C["muted"], C["line"], 11, 28)
s.rect(1040, 224, 280, 346, "#1A2326", 6, C["line2"])
s.rect(1052, 236, 256, 322, "#263B43", 4, filter="blur")
s.circle(1180, 366, 22, C["card"])
s.text(1180, 373, "✦", 18, C["accent"], 500, "middle")
s.text(1180, 416, "正在快捷编辑 · 12 秒", 12, C["text"], 500, "middle")
s.text(1180, 586, "原图不变，新图自动避让", 11, C["dim"], 400, "middle")
s.rect(650, 714, 670, 64, C["panel2"], 12, C["line2"])
s.text(672, 753, "把背景换成夜晚，其余保持不变", 13, C["text"])
s.button(1218, 727, 82, "生成", True, 38, 12)
bottom_toolbar(s)
s.save("05-image-editing.svg")

# 06 System states
s = SVG("06 等待失败与拒绝")
topbar(s, "状态与反馈", True)
conversation_header(s)
user_msg(s, 140, "先查资料，再设计一张城市文化海报")
agent_label(s, 232)
s.rect(16, 252, 368, 52, C["panel2"], 10, C["line"])
s.text(32, 283, "⌁  8 个网页", 13, C["text"], 500)
s.text(350, 283, "⌄", 14, C["muted"], 400, "end")
s.rect(16, 320, 368, 142, "#2A2024", 12, "#57343D")
s.text(32, 350, "请求被内容政策拒绝", 14, C["red"], 600)
s.text(32, 380, "无法按指定形象复刻，可改为原创角色。", 12, C["muted"])
s.text(32, 404, "你可以编辑提示词，或采用合规替代方案。", 12, C["muted"])
s.button(32, 420, 112, "编辑提示词", False, 32, 11)
s.rect(16, 480, 368, 96, C["panel2"], 12, C["line"])
s.text(32, 510, "网络连接失败", 13, C["orange"], 600)
s.text(32, 536, "已自动重试，提示词和参数仍保留。", 12, C["muted"])
s.button(276, 494, 84, "重试", False, 34, 12)
composer(s)
canvas_bg(s)
s.rect(448, 88, 660, 46, "#352328", 10, "#6A3944")
s.circle(470, 111, 5, C["red"])
s.text(486, 116, "生成失败：内容不符合图像模型的内容政策，请修改后重试", 12, "#FFB1B1")
s.text(1088, 116, "×", 16, C["muted"], 400, "end")
s.rect(610, 200, 340, 420, C["panel2"], 8, C["line2"])
s.circle(780, 360, 28, C["card"])
s.text(780, 369, "✦", 22, C["accent"], 500, "middle")
s.text(780, 432, "生成中", 15, C["text"], 600, "middle")
s.text(780, 462, "已等待 24 秒", 12, C["muted"], 400, "middle")
s.line(652, 566, 908, 566, C["line2"], 4)
s.line(652, 566, 790, 566, C["accent"], 4)
s.text(780, 650, "城市文化海报 · 自动比例", 11, C["dim"], 400, "middle")
s.rect(1010, 236, 300, 226, C["panel2"], 12, C["line2"])
s.text(1030, 268, "图片信息", 14, C["text"], 600)
s.text(1030, 306, "质量", 11, C["dim"])
s.text(1290, 306, "高", 12, C["text"], 500, "end")
s.text(1030, 338, "比例 / 尺寸", 11, C["dim"])
s.text(1290, 338, "2:3 · 1024×1536", 12, C["text"], 500, "end")
s.text(1030, 370, "数量", 11, C["dim"])
s.text(1290, 370, "1 张", 12, C["text"], 500, "end")
s.button(1030, 402, 260, "复制提示词与参数", False, 38, 12)
s.pill(1020, 500, 272, "不显示虚假百分比或中间预览", C["panel2"], C["muted"], C["line"], 11, 30)
bottom_toolbar(s)
s.save("06-system-states.svg")

files = sorted(OUT.glob('0*.svg'))
board = ['<svg xmlns="http://www.w3.org/2000/svg" width="4452" height="1944" viewBox="0 0 4452 1944">',
         '<title>mylovart 图像设计工具 · v0.1 全页面设计</title>',
         '<rect width="4452" height="1944" fill="#080A0D"/>']
for i, path in enumerate(files):
    col, row = i % 3, i // 3
    x, y = 36 + col * 1488, 54 + row * 948
    board.append(f'<text x="{x}" y="{y-18}" font-family="Inter, Microsoft YaHei, sans-serif" font-size="18" font-weight="600" fill="#929DA8">{escape(path.stem)}</text>')
    content = path.read_text(encoding='utf-8')
    start = content.find('>') + 1
    end = content.rfind('</svg>')
    inner = content[start:end]
    board.append(f'<svg x="{x}" y="{y}" width="1440" height="900" viewBox="0 0 1440 900">{inner}</svg>')
board.append('</svg>')
(OUT / 'nova-all-screens.svg').write_text('\n'.join(board), encoding='utf-8')
print('\n'.join(str(p) for p in sorted(OUT.glob('*.svg'))))
