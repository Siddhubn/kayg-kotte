import json
import random
import unittest

from apphandoff.codec import HandoffError, strict_json


class FuzzTests(unittest.TestCase):
    def test_10000_seeded_json_and_hostile_bytes(self):
        rng=random.Random(20261228)
        atoms=[None,True,False,0,1,-1,1.25,'ನಮಸ್ಕಾರ 👋','résumé','x'*20]
        def value(depth=0):
            if depth<4 and rng.randrange(5)==0:
                return [value(depth+1) for _ in range(rng.randrange(4))]
            if depth<4 and rng.randrange(5)==0:
                return {'k'+str(i):value(depth+1) for i in range(rng.randrange(4))}
            return rng.choice(atoms)
        for _ in range(10000):
            original=value()
            wire=json.dumps(original,ensure_ascii=False,separators=(',',':')).encode()
            self.assertEqual(strict_json(wire),original)
            hostile=bytes(rng.randrange(256) for _ in range(rng.randrange(64)))
            try:strict_json(hostile)
            except HandoffError:pass

if __name__=='__main__':unittest.main()
