import io
import json
from pathlib import Path
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

import prelabel
from worker import Worker, binding_for


IMAGE_CONFIG = """<View><Image name="image" value="$image"/>
<Choices name="classification" toName="image" required="true">
<Choice value="正常" alias="label_2b26b6c99549c8823763b5c7e0e7ee32"/>
<Choice value="异常" alias="label_31e67818e7804b2d5b7493f1196399a3"/>
</Choices></View>"""


class WorkerLabelsTest(unittest.TestCase):
    def test_worker_loads_managed_key_once_and_keeps_claim_payload_unchanged(self):
        worker = Worker("http://127.0.0.1:8083", "fixture-worker", {"mode": "image"})
        execution_id = uuid4()
        path = f"/executions/{execution_id}"
        execution = {"executionId": str(execution_id), "generation": 4,
                     "onlineModel": {"managedCredential": True, "protocol": "openai-chat"}}
        items = [{"sampleId": str(uuid4())} for _ in range(2)]
        worker.infer = Mock(return_value=prelabel.Prediction([]))

        def respond(method, endpoint, body=None, query=None, key=None):
            if endpoint == path + "/items":
                return {"items": items}
            if endpoint == path + "/credential":
                self.assertEqual(query, {"generation": 4})
                return {"apiKey": "fixture-managed"}
            self.assertNotIn("fixture-managed", json.dumps(body))
            return None

        worker.call = Mock(side_effect=respond)
        worker.execute(execution)
        self.assertEqual(worker.infer.call_count, 2)
        worker.call.assert_any_call("GET", path + "/credential", query={"generation": 4})
        self.assertEqual(sum(call.args[1] == path + "/credential" for call in worker.call.call_args_list), 1)
        self.assertNotIn("apiKey", execution["onlineModel"])
        for call in worker.infer.call_args_list:
            self.assertEqual(call.args[2]["onlineModel"]["apiKey"], "fixture-managed")

    def test_image_uses_display_labels_in_prompt_and_serializes_selected_alias(self):
        worker = Worker("http://127.0.0.1:8083", "fixture", {
            "mode": "image", "options": {"weights": "stub", "projector": "stub"},
        })
        worker.call = Mock(return_value={
            "task": {"data": {"image": "000.JPG"}},
            "resources": [{"field": "image", "mediaType": "image/jpeg",
                           "resourceId": "c55a319e-03d0-4f48-9d41-23e4d7802cab"}],
        })
        worker.request = Mock(return_value=io.BytesIO(b"test image"))

        def respond(**kwargs):
            prompt = json.loads(kwargs["messages"][0]["content"][0]["text"])
            self.assertEqual(prompt["labels"], ["正常", "异常"])
            self.assertEqual(prompt["guidelines"], "发现表面裂痕就标异常。")
            model_output = json.dumps({"label": "异常"})
            return {"choices": [{"message": {"content": model_output}}]}

        model = Mock()
        model.create_chat_completion.side_effect = respond
        with patch.object(prelabel, "prompted_model", return_value=model):
            prediction = worker.infer("/sample", {"generation": 1}, {
                "editorConfig": {"labelConfig": IMAGE_CONFIG},
                "specInstructions": "发现表面裂痕就标异常。",
            })
        self.assertEqual(prediction.candidates[0]["value"]["choices"], ["label_31e67818e7804b2d5b7493f1196399a3"])
        self.assertIsNone(prediction.confidence)

    def test_energy_daily_and_interval_controls_use_their_own_aliases(self):
        xml = Path(__file__).with_name("energy-prelabel.xml").read_text(encoding="utf-8")
        xml = xml.replace('<Choice value="低负荷"', '<Choice value="低负荷" alias="label_low"')
        xml = xml.replace('<Label value="尖峰"', '<Label value="尖峰" alias="label_spike"')
        binding, _, _ = binding_for({"labelConfig": xml}, "timeseries")
        regions = prelabel.prompted_intervals(binding, [7, 8], [{"label": "尖峰", "start": 8, "end": 8}])
        candidates = prelabel.series_result(binding, regions, "低负荷", "08 时读数升高。")
        self.assertEqual(candidates[0]["value"]["choices"], ["label_low"])
        self.assertEqual(candidates[1]["value"]["timeserieslabels"], ["label_spike"])

    def test_image_labels_without_alias_keep_their_values(self):
        xml = IMAGE_CONFIG.replace(' alias="label_2b26b6c99549c8823763b5c7e0e7ee32"', "")
        binding, _, _ = binding_for({"labelConfig": xml}, "image")
        self.assertEqual(prelabel.result(binding, "choices", {"choices": ["正常"]})["value"]["choices"],
                         ["正常"])
