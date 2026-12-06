import importlib.util
import io
import json
import re
from pathlib import Path
import tempfile
import unittest
import zipfile
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1] / 'record-data-adapter/record_codec.py'
spec = importlib.util.spec_from_file_location('record_codec', SOURCE)
codec = importlib.util.module_from_spec(spec)
spec.loader.exec_module(codec)


class RecordCodecTest(unittest.TestCase):
    def test_published_contract_schemas_are_valid_and_separate_table_from_documents(self):
        from jsonschema import Draft202012Validator
        folder = SOURCE.parents[1] / 'src/main/resources/schemas/record-data'
        for path in folder.glob('*.schema.json'):
            schema = json.loads(path.read_text(encoding='utf-8'))
            Draft202012Validator.check_schema(schema)
            if path.name.endswith('result-v1.schema.json'):
                validator = Draft202012Validator(schema)
                if 'structured-range-result' in schema['$id']:
                    result = {
                        'schemaVersion': 'structured-range-result@1.0.0',
                        'marks': [{'id': 'row-1', 'scope': 'row', 'paths': [], 'labelId': 'valid'}],
                    }
                elif 'structured-entity-result' in schema['$id']:
                    result = {
                        'schemaVersion': 'structured-entity-result@1.0.0',
                        'entities': [{'id': 'e1', 'path': '/name', 'start': 0, 'end': 1, 'labelId': 'person'}],
                        'relations': [],
                    }
                else:
                    result = {
                        'schemaVersion': 'semi-structured-relation-result@1.0.0',
                        'entities': [],
                        'relations': [{'from': '/person', 'to': '/organization', 'labelId': 'works-for'}],
                    }
                validator.validate(result)
                self.assertFalse(validator.is_valid({'unexpected': True}))
        self.assertEqual({
            'structured-records-input-v1.schema.json',
            'structured-records-result-v1.schema.json',
            'structured-range-result-v1.schema.json',
            'semi-structured-documents-input-v1.schema.json',
            'semi-structured-documents-result-v1.schema.json',
        }, {path.name for path in folder.glob('*.schema.json')})

    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        self.addCleanup(self.folder.cleanup)

    def parse(self, name, text, structured=False):
        path = self.root / 'source.input'
        path.write_bytes(text if isinstance(text, bytes) else text.encode('utf-8'))
        return list(codec.parse_file(path, name, structured))

    def test_csv_preserves_keys_values_and_reports_bad_row(self):
        rows = self.parse('data.csv', 'id,label,a/b\n001,原标签,"两,列"\n2,短行\n', True)
        self.assertEqual({'id': '001', 'label': '原标签', 'a/b': '两,列'}, rows[0]['record'])
        self.assertEqual(3, rows[1]['row'])
        self.assertIn('error', rows[1])
        with self.assertRaises(ValueError):
            self.parse('duplicate.csv', 'id,id\na,b\n', True)

    def test_xlsx_all_sheets_static_values_only(self):
        from openpyxl import Workbook
        book = Workbook()
        book.active.append(['id', 'amount'])
        book.active.append(['001', 0])
        book.active.append(['002', '=1+1'])
        sheet = book.create_sheet('第二张表')
        sheet.append(['id', 'amount'])
        sheet.append(['003', -2])
        path = self.root / 'data.xlsx'
        book.save(path)
        rows = self.parse('data.xlsx', path.read_bytes(), True)
        self.assertEqual(0, rows[0]['record']['amount'])
        self.assertIn('error', rows[1])
        self.assertEqual('第二张表', rows[2]['sheet'])

    def test_parquet_roundtrip_preserves_null_zero_and_key(self):
        import pyarrow as pa
        import pyarrow.parquet as pq
        path = self.root / 'data.parquet'
        pq.write_table(pa.Table.from_pylist([{'id': '001', 'amount': 0}, {'id': '002', 'amount': None}]), path)
        rows = self.parse('data.parquet', path.read_bytes(), True)
        self.assertEqual([{'id': '001', 'amount': 0}, {'id': '002', 'amount': None}], [r['record'] for r in rows])
        (self.root / 'rows.json').write_text(codec.dumps([r['record'] for r in rows]), encoding='utf-8')
        codec.run(self.root, {'action': 'recordsParquet'})
        self.assertEqual([r['record'] for r in rows], pq.read_table(self.root / 'records.parquet').to_pylist())

    def test_json_jsonl_preserve_raw_and_report_line(self):
        text = '{ "a/b": "中文😀", "~": null }'
        row = self.parse('data.json', text)[0]
        self.assertEqual(text, row['raw'])
        self.assertEqual('中文😀', codec.pointer(row['record'], '/a~1b'))
        rows = self.parse('data.jsonl', text + '\nnot-json\n{"id":2}\n')
        self.assertEqual(2, rows[1]['row'])
        self.assertIn('error', rows[1])
        self.assertEqual(3, rows[2]['row'])
        with self.assertRaises(ValueError):
            self.parse('data.json', '{"id":1,"id":2}')

    def test_xml_yaml_preserve_document_and_reject_executable_inputs(self):
        xml = '<record id="1">甲<name>乙</name>丙</record>'
        row = self.parse('data.xml', xml)[0]
        self.assertEqual(xml, row['raw'])
        self.assertEqual('丙', row['record']['children'][0]['tail'])
        for name, text in [('data.xml', '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>'), ('data.yaml', 'a: &a [*a]'), ('data.yaml', '!!python/object/apply:os.system [echo nope]'), ('data.yaml', 'id: 1\nid: 2')]:
            with self.subTest(name=name, text=text), self.assertRaises(Exception):
                self.parse(name, text)
        self.assertEqual('中文', self.parse('data.yaml', 'id: "001"\nname: 中文\n')[0]['record']['name'])

    def test_schema_and_mapping_are_checked_without_network(self):
        config = {'schema': {'type': 'object', 'required': ['name'], 'properties': {'name': {'type': 'string', 'minLength': 2}}}, 'fieldMapping': {'name': '/客户/名称'}}
        codec.validate_config(config)
        self.assertEqual([], codec.issues({'客户': {'名称': '张三'}}, config))
        self.assertTrue(codec.issues({'客户': {'名称': ''}}, config))
        for schema in [{'type': 'unknown'}, {'$ref': 'https://example.invalid/schema.json'}]:
            with self.assertRaises(Exception):
                codec.validate_config({'schema': schema})

    def test_result_rejects_foreign_labels_paths_entities_and_relations(self):
        record = {'text': '甲😀乙'}
        valid = {
            'schemaVersion': 'structured-entity-result@1.0.0',
            'entities': [{'id': 'a', 'path': '/text', 'start': 1, 'end': 3, 'labelId': 'person'}],
            'relations': [],
        }
        options = {
            'require_record_label': False,
            'allow_entities': True,
            'result_schema_version': 'structured-entity-result@1.0.0',
            'entity_labels': ['person'],
        }
        self.assertEqual([], codec.validate_result(record, valid, [], True, True, {}, **options)['issues'])
        for invalid in [
            {**valid, 'entities': [{'id': 'a', 'path': '/text', 'start': 1, 'end': 3, 'labelId': 'foreign'}]},
            {**valid, 'entities': [{'id': 'a', 'path': '/absent', 'start': 1, 'end': 3, 'labelId': 'person'}]},
            {**valid, 'entities': [{'id': 'a', 'path': '/text', 'start': 2, 'end': 3, 'labelId': 'person'}]},
        ]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                codec.validate_result(record, invalid, [], True, True, {}, **options)

        relation_record = {'person': '甲', 'organization': '乙'}
        relation_options = {
            'require_record_label': False,
            'allow_entities': True,
            'allow_relations': True,
            'result_schema_version': 'semi-structured-relation-result@1.0.0',
            'entity_labels': ['person'],
        }
        relation_result = {
            'schemaVersion': 'semi-structured-relation-result@1.0.0',
            'entities': [],
            'relations': [{'from': '/person', 'to': '/organization', 'labelId': 'works-for'}],
        }
        self.assertEqual([], codec.validate_result(
            relation_record, relation_result, ['works-for'], True, False, {}, **relation_options
        )['issues'])
        invalid_relation = {
            **relation_result,
            'relations': [{'from': '/person', 'to': '/missing', 'labelId': 'works-for'}],
        }
        with self.assertRaises(ValueError):
            codec.validate_result(
                relation_record, invalid_relation, ['works-for'], True, False, {}, **relation_options
            )

    def test_completion_and_rule_disposition(self):
        codec.validate_result({}, {}, ['ok'], False, True, {})
        with self.assertRaises(ValueError):
            codec.validate_result({}, {}, ['ok'], True, True, {})
        config = {'schema': {'required': ['missing']}}
        with self.assertRaises(ValueError):
            codec.validate_result({}, {'labelId': 'ok'}, ['ok'], True, True, config)
        codec.validate_result({}, {'labelId': 'ok', 'notes': '源文件缺字段，已复核'}, ['ok'], True, True, config)
        with self.assertRaises(ValueError):
            codec.validate_result({}, {'labelId': 'ok', 'notes': '已说明'}, ['ok'], True, True, {**config, 'blockOnErrors': True})


class XlsxUploadTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.root = Path(self.folder.name)
        self.addCleanup(self.folder.cleanup)

    def workbook(self):
        from openpyxl import Workbook
        book = Workbook()
        book.active.title = '有效数据'
        book.active.append(['id', 'amount', 'enabled'])
        book.active.append(['001', 0, False])
        return book

    def workbook_bytes(self, book):
        output = io.BytesIO()
        book.save(output)
        book.close()
        return output.getvalue()

    def parse(self, data):
        source = self.root / 'source.input'
        source.write_bytes(data)
        return list(codec.parse_file(source, 'data.xlsx', True))

    def run_parse(self, data):
        (self.root / 'source.input').write_bytes(data)
        return codec.run(self.root, {'action': 'recordsParse', 'sourceName': 'data.xlsx', 'structured': True})

    def test_blank_style_only_and_whitespace_sheets_are_skipped(self):
        from openpyxl.styles import Font
        book = self.workbook()
        book.create_sheet('前置空表', 0)
        book.create_sheet('Sheet2')
        book.create_sheet('只有格式')['G20'].font = Font(bold=True)
        book.create_sheet('只有空白').append([' ', '\t'])
        result = self.run_parse(self.workbook_bytes(book))
        self.assertEqual(1, result['count'])
        self.assertEqual(0, result['errorCount'])
        record = json.loads((self.root / 'records.jsonl').read_text(encoding='utf-8'))
        self.assertEqual({'id': '001', 'amount': 0, 'enabled': False}, record['record'])
        self.assertEqual('有效数据', record['sheet'])

    def test_bad_header_sheet_is_isolated_and_following_sheet_survives(self):
        for header in [['id', 'id'], ['id', 1], ['id', None, 'name'], ['id', True]]:
            with self.subTest(header=header):
                book = self.workbook()
                book.create_sheet('坏表').append(header)
                tail = book.create_sheet('后续有效表')
                tail.append(['id'])
                tail.append(['003'])
                result = self.run_parse(self.workbook_bytes(book))
                self.assertEqual(2, result['count'])
                self.assertEqual(1, result['errorCount'])
                error = result['errors'][0]
                self.assertEqual(('坏表', 1, 'B'), (error['sheet'], error['row'], error['column']))
                self.assertEqual('INVALID_RECORD_HEADER', error['code'])
                self.assertIn('工作表「坏表」', error['error'])

    def test_first_row_missing_header_is_not_replaced_with_later_data(self):
        from openpyxl import Workbook
        book = Workbook()
        book.active.title = '没有表头'
        book.active.append([None, None])
        book.active.append(['001', 2])
        result = self.run_parse(self.workbook_bytes(book))
        self.assertEqual(0, result['count'])
        self.assertEqual(1, result['errorCount'])
        self.assertEqual(1, result['errors'][0]['row'])
        self.assertIn('第 2 行存在数据', result['errors'][0]['error'])

    def test_trailing_formatting_does_not_create_blank_header_columns(self):
        from openpyxl.styles import Font
        book = self.workbook()
        book.active['G1'].font = Font(bold=True)
        book.active['G20'].font = Font(bold=True)
        rows = self.parse(self.workbook_bytes(book))
        self.assertEqual(1, len(rows))
        self.assertEqual(['id', 'amount', 'enabled'], list(rows[0]['record']))

    def test_extra_data_without_header_is_reported_instead_of_dropped(self):
        book = self.workbook()
        book.active.append(['002', 3, True, 'must-not-disappear'])
        result = self.run_parse(self.workbook_bytes(book))
        self.assertEqual(1, result['count'])
        self.assertEqual(1, result['errorCount'])
        self.assertEqual((3, 'D'), (result['errors'][0]['row'], result['errors'][0]['column']))
        self.assertIn('缺少表头', result['errors'][0]['error'])

    def test_short_rows_preserve_nulls_zero_false_and_text_whitespace(self):
        book = self.workbook()
        book.active.append(['002'])
        book.active.append(['003', 1, '  '])
        records = [item['record'] for item in self.parse(self.workbook_bytes(book))]
        self.assertEqual({'id': '001', 'amount': 0, 'enabled': False}, records[0])
        self.assertEqual({'id': '002', 'amount': None, 'enabled': None}, records[1])
        self.assertEqual('  ', records[2]['enabled'])

    def test_stale_or_enormous_dimensions_do_not_hide_data_or_expand_grid(self):
        content = self.workbook_bytes(self.workbook())
        for dimension in ['A1:A1', 'A1:XFD1048576']:
            with self.subTest(dimension=dimension):
                output = io.BytesIO()
                with zipfile.ZipFile(io.BytesIO(content)) as original, zipfile.ZipFile(output, 'w') as changed:
                    for entry in original.infolist():
                        data = original.read(entry)
                        if entry.filename == 'xl/worksheets/sheet1.xml':
                            data, count = re.subn(rb'<dimension ref="[^"]+"\s*/>', ('<dimension ref="' + dimension + '"/>').encode(), data)
                            self.assertEqual(1, count)
                        changed.writestr(entry, data)
                rows = self.parse(output.getvalue())
                self.assertEqual(1, len(rows))
                self.assertEqual('001', rows[0]['record']['id'])

    def test_corrupt_sheet_keeps_its_name_and_other_sheets_survive(self):
        book = self.workbook()
        tail = book.create_sheet('后续有效表')
        tail.append(['id'])
        tail.append(['003'])
        content = self.workbook_bytes(book)
        output = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(content)) as original, zipfile.ZipFile(output, 'w') as changed:
            for entry in original.infolist():
                data = original.read(entry)
                if entry.filename == 'xl/worksheets/sheet1.xml':
                    self.assertIn(b'<v>0</v>', data)
                    data = data.replace(b'<v>0</v>', b'<v>invalid-number</v>')
                changed.writestr(entry, data)
        result = self.run_parse(output.getvalue())
        self.assertEqual(1, result['count'])
        self.assertEqual(1, result['errorCount'])
        self.assertEqual('有效数据', result['errors'][0]['sheet'])
        self.assertEqual('INVALID_XLSX', result['errors'][0]['code'])

    def test_merged_header_with_unlabelled_data_is_reported(self):
        from openpyxl import Workbook
        book = Workbook()
        book.active.title = '合并表头'
        book.active['A1'] = 'title'
        book.active.merge_cells('A1:B1')
        book.active.append(['001', 2])
        result = self.run_parse(self.workbook_bytes(book))
        self.assertEqual(0, result['count'])
        self.assertEqual(('合并表头', 2, 'B'), tuple(result['errors'][0][key] for key in ['sheet', 'row', 'column']))

    def test_formulas_and_excel_errors_report_physical_row_and_column(self):
        book = self.workbook()
        book.active.append(['002', '=1+1', True])
        book.active.append(['003', '#DIV/0!', True])
        result = self.run_parse(self.workbook_bytes(book))
        self.assertEqual(1, result['count'])
        self.assertEqual(2, result['errorCount'])
        self.assertEqual([3, 4], [error['row'] for error in result['errors']])
        self.assertTrue(all(error['sheet'] == '有效数据' and error['column'] == 'B' for error in result['errors']))

    def test_formula_or_error_header_does_not_block_other_sheet(self):
        for value in ['=1+1', '#DIV/0!']:
            with self.subTest(value=value):
                book = self.workbook()
                book.create_sheet('坏表头').append(['id', value])
                result = self.run_parse(self.workbook_bytes(book))
                self.assertEqual(1, result['count'])
                self.assertEqual('INVALID_RECORD_HEADER', result['errors'][0]['code'])
                self.assertIn('静态文本列名', result['errors'][0]['error'])

    def test_empty_and_header_only_workbooks_have_clear_file_error(self):
        from openpyxl import Workbook
        for with_header in (False, True):
            with self.subTest(with_header=with_header):
                book = Workbook()
                if with_header:
                    book.active.append(['id'])
                result = self.run_parse(self.workbook_bytes(book))
                self.assertEqual(0, result['count'])
                self.assertEqual(1, result['errorCount'])
                self.assertEqual('EMPTY_RECORD_FILE', result['errors'][0]['code'])
                self.assertNotIn('row', result['errors'][0])

    def test_misnamed_non_workbook_and_corrupt_zip_have_actionable_errors(self):
        ordinary_zip = io.BytesIO()
        with zipfile.ZipFile(ordinary_zip, 'w') as archive:
            archive.writestr('readme.txt', 'not a workbook')
        for data, code in [(b'id,value\n1,2\n', 'FILE_FORMAT_MISMATCH'),
                           (b'PK\x03\x04broken', 'INVALID_XLSX'),
                           (ordinary_zip.getvalue(), 'FILE_FORMAT_MISMATCH')]:
            with self.subTest(code=code):
                result = self.run_parse(data)
                self.assertEqual(0, result['count'])
                self.assertEqual(1, result['errorCount'])
                self.assertEqual(code, result['errors'][0]['code'])

    def test_scanning_expansion_and_record_limits_cannot_be_bypassed(self):
        content = self.workbook_bytes(self.workbook())
        for limit, value, message in [('MAX_XLSX_SCANNED_ROWS', 1, '扫描上限'),
                                      ('MAX_XLSX_SCANNED_CELLS', 2, '扫描上限'),
                                      ('MAX_XLSX_COLUMNS', 2, '列扫描上限'),
                                      ('MAX_BYTES', 32, '展开大小')]:
            with self.subTest(limit=limit), patch.object(codec, limit, value), self.assertRaisesRegex(ValueError, message):
                self.parse(content)
        book = self.workbook()
        book.active.append(['002', 1, True])
        with patch.object(codec, 'MAX_RECORDS', 1), self.assertRaisesRegex(ValueError, '10000'):
            self.run_parse(self.workbook_bytes(book))

    def test_input_bytes_are_preserved(self):
        content = self.workbook_bytes(self.workbook())
        self.run_parse(content)
        self.assertEqual(content, (self.root / 'source.input').read_bytes())


if __name__ == '__main__':
    unittest.main()
