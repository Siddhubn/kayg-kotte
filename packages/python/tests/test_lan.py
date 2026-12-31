import json
import pathlib
import subprocess
import tempfile
import unittest

from apphandoff import create_handoff
from apphandoff.demo import DraftAdapter
from apphandoff.lan import create_receiver_offer,send_lan

ROOT=pathlib.Path(__file__).resolve().parents[3]

class LanTests(unittest.TestCase):
    def test_python_flow_via_node_relay(self):
        server=subprocess.Popen(['node',str(ROOT/'packages/js/test/serve.mjs')],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        try:
            address=server.stdout.readline().strip()
            self.assertTrue(address.startswith('http://127.0.0.1:'))
            with tempfile.TemporaryDirectory() as temporary:
                root=pathlib.Path(temporary)
                source=DraftAdapter(root/'source.db');source.init('Python LAN')
                target=DraftAdapter(root/'target.db')
                sender=create_handoff(app_id='org.example.notes',journal_path=root/'sender-journal.db');sender.register(source)
                receiver=create_handoff(app_id='org.example.notes',journal_path=root/'receiver-journal.db');receiver.register(target)
                session=create_receiver_offer(address,60)
                captured=sender.capture('draft')
                self.assertEqual(send_lan(sender,captured.handle,session.offer_text(),address,True),'uploaded')
                preview=session.inspect(receiver,'draft')
                self.assertFalse(preview.target_exists)
                result=session.apply_and_ack(receiver,preview.handle,'create',True)
                self.assertEqual(result['receipt']['status'],'applied')
                self.assertTrue(result['acknowledged'])
                self.assertEqual(target.capture()['state']['text'],'Python LAN')
                self.assertEqual(source.capture()['state']['text'],'Python LAN')
                second=DraftAdapter(root/'target-js.db')
                second_receiver=create_handoff(app_id='org.example.notes',journal_path=root/'target-js-journal.db');second_receiver.register(second)
                second_session=create_receiver_offer(address,60)
                sent=subprocess.run(['node',str(ROOT/'packages/js/test/lan-sender.mjs')],input=__import__('json').dumps({'base':address,'offer':second_session.offer_text(),'state':{'text':'JS to Python LAN','cursor':2}}),text=True,capture_output=True,timeout=15,check=True)
                self.assertEqual(sent.stdout,'uploaded')
                second_preview=second_session.inspect(second_receiver,'draft')
                second_result=second_session.apply_and_ack(second_receiver,second_preview.handle,'create',True)
                self.assertEqual(second_result['receipt']['status'],'applied')
                self.assertEqual(second.capture()['state']['text'],'JS to Python LAN')
                js_receiver=subprocess.Popen(['node',str(ROOT/'packages/js/test/lan-receiver.mjs'),address],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
                try:
                    offer=js_receiver.stdout.readline().strip()
                    self.assertTrue(offer.startswith('aho1:'))
                    captured=sender.capture('draft')
                    self.assertEqual(send_lan(sender,captured.handle,offer,address,True),'uploaded')
                    js_receiver.stdin.write('go\n');js_receiver.stdin.close()
                    result=json.loads(js_receiver.stdout.readline())
                    self.assertEqual(result,{'state':{'text':'Python LAN','cursor':10},'status':'applied','acknowledged':True})
                    self.assertEqual(js_receiver.wait(timeout=15),0)
                finally:
                    if js_receiver.poll() is None:js_receiver.kill();js_receiver.wait()
                    if not js_receiver.stdin.closed:js_receiver.stdin.close()
                    js_receiver.stdout.close();js_receiver.stderr.close()
        finally:
            server.terminate()
            try:server.wait(timeout=5)
            except subprocess.TimeoutExpired:server.kill();server.wait()
            server.stdout.close();server.stderr.close()

if __name__=='__main__':unittest.main()
