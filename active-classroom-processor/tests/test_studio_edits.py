"""Studio removal of any object (animated or not) and text edits that keep mixed run styles."""
from xml.etree import ElementTree as ET
from builds import analyze_pptx
from studio import apply_studio_edits, inspect_slide, parse_studio_edits
from test_builds_unit import timing_xml
from test_gifs import make_pptx, text_xml
from test_studio import StudioCase, box, make_deck, run

A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"


def effect(shape_id, node_type, number):
    return (f'<p:par><p:cTn id="{number}" nodeType="{node_type}" presetClass="entr" presetID="1"><p:childTnLst><p:set><p:cBhvr>'
            f'<p:cTn id="{number + 100}" dur="1"/><p:tgtEl><p:spTgt spid="{shape_id}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst>'
            f'</p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set></p:childTnLst></p:cTn></p:par>')


def click_group(*effects):
    """PowerPoint layout: click par > step par > effects."""
    return ('<p:par><p:cTn id="30" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>'
            '<p:par><p:cTn id="31" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>' + "".join(effects) + '</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>')


def timeline(*groups, builds=""):
    return (f'<p:timing><p:tnLst><p:par><p:cTn id="1" nodeType="tmRoot"><p:childTnLst><p:seq><p:cTn id="2" nodeType="mainSeq">'
            f'<p:childTnLst>{"".join(groups)}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>{builds}</p:timing>')


class RemoveElementTests(StudioCase):
    def removed(self, deck, shape_id, name="removed.pptx"):
        target = self.root / name
        apply_studio_edits(deck, target, [{"slideIndex": 0, "id": shape_id, "removeElement": True}])
        return target

    def animated(self, shapes, timing):
        return make_pptx(self.root / "animated.pptx", [(shapes, {}, timing)])

    def test_quita_un_objeto_animado_y_conserva_los_demas_pasos(self):
        deck = self.animated(text_xml(100) + text_xml(101), timing_xml(["100", "101"]))
        self.assertEqual(analyze_pptx(deck)["slides"][0]["steps"], [["100"], ["101"]])
        target = self.removed(deck, "100")
        plan = analyze_pptx(target)
        self.assertEqual((plan["slides"][0]["steps"], plan["slides"][0]["warnings"], plan["stateCount"]), ([["101"]], [], 2))
        self.assertNotIn('spid="100"', self.read(target).decode())

    def test_quitar_el_clic_de_un_grupo_promueve_el_siguiente_efecto_conjunto(self):
        group = click_group(effect("100", "clickEffect", 40), effect("101", "withEffect", 41))
        deck = self.animated(text_xml(100) + text_xml(101), timeline(group))
        target = self.removed(deck, "100")
        plan = analyze_pptx(target)
        self.assertEqual((plan["slides"][0]["steps"], plan["slides"][0]["warnings"]), ([["101"]], []))

    def test_quitar_el_ultimo_objeto_animado_elimina_la_linea_de_tiempo(self):
        deck = self.animated(text_xml(100), timeline(click_group(effect("100", "clickEffect", 40)), builds='<p:bldLst><p:bldP spid="100" grpId="0"/></p:bldLst>'))
        target = self.removed(deck, "100")
        self.assertNotIn(b"<p:timing", self.read(target))
        plan = analyze_pptx(target)
        self.assertEqual((plan["slides"][0]["steps"], plan["slides"][0]["warnings"], plan["stateCount"]), ([], [], 1))

    def test_quitar_un_grupo_limpia_las_animaciones_de_sus_hijos(self):
        group = f'<p:grpSp><p:nvGrpSpPr><p:cNvPr id="20" name="G"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{text_xml(21)}</p:grpSp>'
        deck = self.animated(group + text_xml(101), timeline(click_group(effect("21", "clickEffect", 40)), click_group(effect("101", "clickEffect", 42))))
        target = self.removed(deck, "20")
        self.assertEqual(analyze_pptx(target)["slides"][0]["steps"], [["101"]])
        self.assertNotIn(b'id="20"', self.read(target))

    def test_quita_objetos_que_inspect_solo_puede_quitar(self):
        deck = self.deck()
        listed = self.elements(deck)["5"]
        self.assertTrue(listed["removeOnly"] and not listed["editable"])
        target = self.removed(deck, "5")
        self.assertNotIn("5", self.elements(target))
        self.assertEqual(set(self.elements(target)), {"2", "3", "4"})

    def test_inspect_marca_los_objetos_animados_como_revelados(self):
        group = f'<p:grpSp><p:nvGrpSpPr><p:cNvPr id="20" name="G"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="1" y="2"/><a:ext cx="30" cy="40"/></a:xfrm></p:grpSpPr>{text_xml(21)}</p:grpSp>'
        deck = self.animated(group, timeline(click_group(effect("21", "clickEffect", 40))))
        item = self.elements(deck)["20"]
        self.assertEqual((item["kind"], item["removeOnly"], item.get("hasReveal"), item["width"]), ("group", True, True, 30))

    def test_id_inexistente_o_repetido_falla_sin_escribir(self):
        deck = self.deck()
        for shape_id in ("999", "9"):
            with self.assertRaises(ValueError):
                apply_studio_edits(deck, self.root / "x.pptx", [{"slideIndex": 0, "id": shape_id, "removeElement": True}])
            self.assertFalse((self.root / "x.pptx").exists())

    def test_validacion_del_contrato(self):
        self.assertEqual(parse_studio_edits([{"slideIndex": 0, "id": "5", "removeElement": True}]), [{"slideIndex": 0, "id": "5", "removeElement": True}])
        for invalid in ({"removeElement": False}, {"removeElement": True, "x": 1}, {"removeElement": True, "removeImage": True}):
            with self.assertRaises(ValueError):
                parse_studio_edits([{"slideIndex": 0, "id": "5", **invalid}])


class MixedTextTests(StudioCase):
    def edited(self, deck, shape_id, text):
        self.count = getattr(self, "count", 0) + 1
        target = self.root / f"edited{self.count}.pptx"
        apply_studio_edits(deck, target, [{"slideIndex": 0, "id": shape_id, "text": text}])
        return target

    def runs(self, path, shape_id="2"):
        return [[(item.get("text"), item.get("bold", False)) for item in paragraph] for paragraph in self.paragraphs(path, shape_id)]

    def paragraphs(self, path, shape_id="2"):
        item = self.elements(path)[shape_id]
        result, current = [], []
        for part in item["textRuns"]:
            if part["text"] == "\n":
                result.append(current)
                current = []
            else:
                current.append(part)
        return [*result, current]

    def test_edita_texto_con_varios_estilos_conservando_cada_fragmento(self):
        deck = self.deck(box(2, [run("Uno ", bold=True) + run("dos")]))
        self.assertEqual(self.runs(self.edited(deck, "2", "Uno tres")), [[("Uno ", True), ("tres", False)]])
        self.assertEqual(self.runs(self.edited(deck, "2", "Nuevo Uno dos")), [[("Nuevo Uno ", True), ("dos", False)]])
        self.assertEqual(self.runs(self.edited(deck, "2", "Uno dos y más")), [[("Uno ", True), ("dos y más", False)]])

    def test_conserva_parrafos_y_su_formato_al_editar_cada_uno(self):
        paragraphs = ['<a:pPr algn="ctr"/>' + run("Título", bold=True), '<a:pPr algn="r"/>' + run("Cuerpo uno") + run(" cuerpo dos")]
        deck = self.deck(box(2, paragraphs))
        target = self.edited(deck, "2", "Título nuevo\nCuerpo uno y cuerpo dos")
        title, body = self.runs(target)
        self.assertEqual(title, [("Título nuevo", True)])
        self.assertEqual("".join(text for text, _bold in body), "Cuerpo uno y cuerpo dos")
        self.assertFalse(any(bold for _text, bold in body))
        root = ET.fromstring(self.read(target))
        self.assertEqual([p.find(f"{A}pPr").get("algn") for p in root.iter(f"{A}p")], ["ctr", "r"])
        self.assertEqual(self.elements(target)["2"]["text"], "Título nuevo\nCuerpo uno y cuerpo dos")

    def test_agregar_y_quitar_saltos_de_parrafo(self):
        deck = self.deck(box(2, [run("Uno", bold=True), run("Dos")]))
        merged = self.edited(deck, "2", "UnoDos")
        self.assertEqual(self.runs(merged), [[("Uno", True), ("Dos", False)]])
        split = self.edited(merged, "2", "Uno\nDos")
        self.assertEqual(self.runs(split), [[("Uno", True)], [("Dos", False)]])

    def test_texto_de_un_run_acepta_saltos_y_conserva_el_estilo(self):
        deck = self.deck(box(2, [run("Hola", size=1800, bold=True)]))
        target = self.edited(deck, "2", "Hola\nmundo")
        self.assertEqual(self.runs(target), [[("Hola", True)], [("mundo", True)]])
        sizes = {node.get("sz") for node in ET.fromstring(self.read(target)).iter(f"{A}rPr")}
        self.assertEqual(sizes, {"1800"})

    def test_reconvertir_desde_el_original_es_determinista(self):
        deck = self.deck(box(2, [run("Uno ", bold=True) + run("dos")]), )
        edit = [{"slideIndex": 0, "id": "2", "text": "Uno tres y cuatro"}]
        first, second = self.root / "a.pptx", self.root / "b.pptx"
        apply_studio_edits(deck, first, edit)
        apply_studio_edits(deck, second, edit)
        self.assertEqual(self.read(first), self.read(second))

    def test_vaciar_el_texto_conserva_un_run_con_su_estilo(self):
        deck = self.deck(box(2, [run("Uno", bold=True) + run("dos")]))
        target = self.edited(deck, "2", "")
        self.assertEqual(self.elements(target)["2"]["text"], "")
        self.assertEqual(len(list(ET.fromstring(self.read(target)).iter(f"{A}r"))), 1)

    def test_valida_saltos_pero_rechaza_control_y_retorno_de_carro(self):
        self.assertEqual(parse_studio_edits([{"slideIndex": 0, "id": "2", "text": "a\nb"}])[0]["text"], "a\nb")
        for text in ("a\rb", "a\x00b", "a\tb"):
            with self.assertRaises(ValueError):
                parse_studio_edits([{"slideIndex": 0, "id": "2", "text": text}])

    def test_estilos_globales_siguen_requiriendo_un_solo_run(self):
        deck = self.deck(box(2, [run("Uno ", bold=True) + run("dos")]))
        with self.assertRaises(ValueError):
            apply_studio_edits(deck, self.root / "x.pptx", [{"slideIndex": 0, "id": "2", "color": "#112233"}])

    def test_texto_con_campos_no_es_editable(self):
        deck = self.deck(box(2, [run("a") + '<a:fld id="{00000000-0000-0000-0000-000000000000}" type="slidenum"><a:t>1</a:t></a:fld>']))
        self.assertNotIn("2", {key for key, item in self.elements(deck).items() if item["editable"]})


class UnlimitedStatesTests(StudioCase):
    def test_plan_de_cientos_de_estados_no_se_trunca(self):
        slides = [(text_xml(100) + text_xml(101), {}, timing_xml(["100", "101"])) for _ in range(150)]
        plan = analyze_pptx(make_pptx(self.root / "many.pptx", slides))
        self.assertEqual(plan["stateCount"], 450)
        self.assertTrue(all(slide["steps"] == [["100"], ["101"]] and not slide["warnings"] for slide in plan["slides"]))

    def test_inspect_sigue_funcionando_tras_quitar_en_una_presentacion_larga(self):
        make_deck(self.root / "long.pptx", [box(2, [run("x")])] * 3)
        target = self.root / "out.pptx"
        apply_studio_edits(self.root / "long.pptx", target, [{"slideIndex": 2, "id": "2", "removeElement": True}])
        self.assertEqual(inspect_slide(target, 2)["elements"], [])
        self.assertEqual(len(inspect_slide(target, 1)["elements"]), 1)
