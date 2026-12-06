import tempfile
import unittest
from pathlib import Path
from record_codec import parse_file, pointer, validate_ranges
from source_view import source_view, utf16


class SourceViewTest(unittest.TestCase):
    def view(self, name, text, row=1):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / name
            file.write_text(text, encoding='utf-8')
            record = next(item['record'] for item in parse_file(file, name, False) if item.get('row') == row)
            view = source_view(file, name, row)
            for field in view['fields']:
                if field['segments']:
                    value = pointer(record, field['path'])
                    self.assertIsInstance(value, str)
                    self.assertLessEqual(max(segment['valueEnd'] for segment in field['segments']), utf16(value))
            return view

    def test_json_preserves_array_fragment_and_unicode_escape_boundaries(self):
        view = self.view('a.json', '[ {"x":"one"},\n  { "x" : "中\\u6587😀" } ]', 2)
        self.assertEqual('{ "x" : "中\\u6587😀" }', view['raw'])
        field = next(item for item in view['fields'] if item['path'] == '/x')
        self.assertEqual(4, field['segments'][-1]['valueEnd'])
        self.assertTrue(any(segment['rawEnd'] - segment['rawStart'] == 6 for segment in field['segments']))

    def test_jsonl_returns_only_assigned_line(self):
        view = self.view('a.jsonl', '{"secret":"other sample"}\n{"x":"current"}\n', 2)
        self.assertNotIn('secret', view['raw'])

    def test_yaml_quoted_folded_and_multiple_documents(self):
        view = self.view('a.yaml', 'hidden: first\n---\nx: "中\\u6587"\nnote: >\n  first line\n  next line\n', 2)
        self.assertNotIn('hidden', view['raw'])
        self.assertTrue(next(item for item in view['fields'] if item['path'] == '/note')['segments'])
        self.view('a.yml', "x: 'it''s valid'\ntext: |\n  first\n  second\n")

    def test_xml_entities_cdata_tail_and_crlf(self):
        view = self.view('a.xml', '<order buyer="A&amp;B"><item>中😀\r\n文</item>tail<item><![CDATA[x<y]]></item></order>')
        paths = {item['path'] for item in view['fields']}
        self.assertTrue({'/attributes/buyer', '/children/0/text', '/children/0/tail', '/children/1/text'} <= paths)
        self.assertIn('&amp;', view['raw'])

    def test_unsafe_xml_and_yaml_are_rejected(self):
        for name, text in [('a.xml', '<!DOCTYPE x [<!ENTITY x "bad">]><x>&x;</x>'), ('a.yaml', 'a: &x [1]\nb: *x')]:
            with self.assertRaises(Exception):
                self.view(name, text)

    def test_xml_namespace_paths_match_imported_record(self):
        view = self.view('a.xml', '<o:order xmlns:o="urn:orders" xmlns:s="urn:supply" s:name="供应乙"><o:item>电机</o:item></o:order>')
        paths = {item['path'] for item in view['fields']}
        self.assertIn('/attributes/{urn:supply}name', paths)
        self.assertIn('/children/0/tag', paths)


class RangeValidationTest(unittest.TestCase):
    schema = 'structured-range-result@1.0.0'
    def result(self, marks):
        return {'schemaVersion': self.schema, 'marks': marks}
    def check(self, marks, done=True, allow_empty=False):
        return validate_ranges({'a/b': None, 'amount': 71.75, 'note': 'x'}, self.result(marks), ['valid', 'error'], done, self.schema, allow_empty)
    def test_row_multi_cells_and_null_numeric_values(self):
        self.check([{'id': 'row', 'scope': 'row', 'paths': [], 'labelId': 'valid'}, {'id': 'cells', 'scope': 'cells', 'paths': ['/a~1b', '/amount'], 'labelId': 'error'}])
    def test_missing_duplicate_and_cross_row_paths_are_rejected(self):
        for paths in [['/absent'], ['/amount', '/amount'], ['/amount/x']]:
            with self.assertRaises(ValueError):
                self.check([{'id': 'a', 'scope': 'cells', 'paths': paths, 'labelId': 'valid'}])
        with self.assertRaises(ValueError):
            self.check([{'id': 'a', 'scope': 'row', 'paths': [], 'labelId': 'valid'}, {'id': 'b', 'scope': 'row', 'paths': [], 'labelId': 'error'}])
    def test_empty_draft_and_completion_rule(self):
        self.check([], done=False)
        self.check([], allow_empty=True)
        with self.assertRaises(ValueError):
            self.check([])


if __name__ == '__main__':
    unittest.main()
