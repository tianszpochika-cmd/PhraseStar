"""L13. Versioned synthetic lexical batches. Generated material stays unapproved and local."""
import argparse
import asyncio
import hashlib
import json
import os
import random
import re
import subprocess
import time
import unicodedata
from collections import Counter
from contextlib import AsyncExitStack
from pathlib import Path

from .app import create_app
from .contract import CONTRACT, QWEN, ROOT, SCHEMAS, blocked
from .drafts import store
from .evaluate import access
from .live_check import loopback
from .memory import private
from .provider import Generation
from .worker import worker

PROMPT = json.loads((ROOT / "ai/experiments/local-qwen-v1/lexical.json").read_text("utf-8"))
DIRECTORY = ROOT / ".runtime/phase2-lexicon"
QUEUES = ROOT / "ai/experiments/local-qwen-v1/queues"
PAUSE = DIRECTORY / "pause"
LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"]
LIMITS = {"A1": (5,10), "A2": (6,13), "B1": (8,17), "B2": (10,20), "C1": (12,24), "C2": (12,26)}


def secured():
    DIRECTORY.mkdir(mode=0o700, parents=True, exist_ok=True)
    if DIRECTORY.resolve() != DIRECTORY.absolute():
        raise ValueError("Unexpected lexical path")
    subprocess.run(["node", "--input-type=module", "-e",
                    "import {secureLocalDirectory} from './scripts/dev/windows/local.mjs';secureLocalDirectory(process.argv[1])",
                    str(DIRECTORY)], cwd=ROOT, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def model_files():
    if os.environ.get("PHRASESTAR_QWEN_KEY"):
        raise ValueError("Dedicated batch requires an unoccupied local worker")
    config = private("model.json")
    for key, variable in [("server", "LOCAL_QWEN_SERVER"), ("model", "LOCAL_REVIEW_GGUF")]:
        path = Path(config[key]["file"])
        if not path.is_absolute() or path.resolve() != path or str(path).startswith(("//","\\\\")):
            raise ValueError("Invalid model configuration")
        with path.open("rb") as data:
            if hashlib.file_digest(data, "sha256").hexdigest() != config[key]["hash"]:
                raise ValueError("Local model changed")
        os.environ[variable] = str(path)


def identity(batch):
    rules = {key:value for key,value in PROMPT.items() if key != "batches"}
    schemas = [CONTRACT["components"]["schemas"][name] for name in ("LexicalBatch","LexicalBlind")]
    return hashlib.sha256(json.dumps([rules,batch,schemas],sort_keys=True).encode()).hexdigest()


def normalize(text):
    return re.sub(r"[\W_]+", " ", unicodedata.normalize("NFKC",text).casefold()).strip()


def validate_queue(request, existing):
    """Validate the complete intake before making any request, including deferred batches."""
    if (set(request)!={"queue","version","language","status","batches"} or
        not re.fullmatch("[a-z][a-z0-9-]{2,36}",request["queue"]) or request["language"]!="en-US" or
        request["status"]!="DRAFT_ONLY" or type(request["version"]) is not int or request["version"]<1 or
        not isinstance(request["batches"],list) or not 1<=len(request["batches"])<=2000):
        raise ValueError("Expected a versioned local draft queue")
    occupied=set(existing)
    seen=set()
    for group in request["batches"]:
        if not isinstance(group,list) or len(group)!=3:
            raise ValueError("Expected three terms per batch")
        for row in group:
            if (not isinstance(row,list) or len(row)!=6 or not all(isinstance(value,str) and
                    value.strip()==value and 1<=len(value)<=128 for value in row)):
                raise ValueError("Malformed lexical target")
            term,pos,sense,grade,*hints=row
            if (not re.fullmatch("[a-z]{2,24}",term) or term in occupied or grade not in LEVELS or
                pos not in {"NOUN","VERB","ADJ","ADV","PREP"} or not re.search("[一-鿿]",sense)
                or blocked("\n".join(row)) or any(re.search(r"[<>\\\x00-\x1f]",s) for s in row)):
                raise ValueError("Unsafe or duplicate lexical target: " + term[:24])
            occupied.add(term)
            for hint in hints:
                normalized=normalize(hint)
                if len(normalized.split())<2 or normalized in seen:
                    raise ValueError("Missing or repeated scenario")
                seen.add(normalized)
    return request


def inventory():
    seen=set()
    for file in (ROOT/"content/curriculum/tracks").glob("*.json"):
        if file.name.startswith(("usage-","dictionary-")):
            data=json.loads(file.read_text("utf-8"))
            terms=data["terms"] if file.name.startswith("dictionary-") else data
            for term,row in terms.items():
                seen.add(term)
                seen.update(normalize(text) for pair in row[-1] for text in pair)
            continue
        if not file.name.startswith(("advanced-","everyday")):
            continue
        for unit in json.loads(file.read_text("utf-8")):
            seen.update(row[0] for row in unit["words"])
            seen.update(normalize(text) for pair in unit["blocks"] for text in pair)
            for examples in unit.get("usage",{}).values():
                seen.update(normalize(text) for pair in examples for text in pair)
    return seen


def intake(name):
    seen=inventory()
    initial={"queue":"pilot","version":1,"language":"en-US","status":"DRAFT_ONLY","batches":PROMPT["batches"]}
    if name=="pilot":
        return validate_queue(initial,seen),seen
    pilot=ROOT/"content/curriculum/tracks/lexical-pilot.json"
    for term,(_,_,examples,_) in json.loads(pilot.read_text("utf-8")).items():
        seen.add(term)
        seen.update(normalize(text) for pair in examples for text in pair)
    validate_queue(initial,inventory())
    hints={normalize(text) for group in initial["batches"] for row in group for text in row[4:]}
    queue=None
    for file in sorted(QUEUES.glob("*.json")):
        if file.is_symlink() or file.stat().st_size>4*1024*1024:
            raise ValueError("Unexpected queue file")
        data=validate_queue(json.loads(file.read_text("utf-8")),seen)
        if data["queue"]!=file.stem or data["queue"]=="pilot":
            raise ValueError("Queue name mismatch")
        extra={normalize(text) for group in data["batches"] for row in group for text in row[4:]}
        if hints.intersection(extra):
            raise ValueError("Repeated scenario from another batch")
        hints.update(extra)
        if name==file.stem:
            queue=data
        else:
            edition=ROOT/"content/curriculum/tracks"/("lexical-"+file.stem+".json")
            if edition.is_file() and not edition.is_symlink():
                for _,_,examples,_ in json.loads(edition.read_text("utf-8")).values():
                    seen.update(normalize(text) for pair in examples for text in pair)
        seen.update(row[0] for group in data["batches"] for row in group)
    if queue is None:
        raise ValueError("Unknown reviewed intake")
    for group in queue["batches"]:
        seen.difference_update(row[0] for row in group)
    return queue,seen


def checkpoint(queue,batch):
    base=identity(batch)
    if queue["queue"]=="pilot":
        return base
    return hashlib.sha256((base+":"+queue["queue"]+":"+str(queue["version"])).encode()).hexdigest()

def edited_checkpoint(queue,batch,revision):
    return hashlib.sha256((checkpoint(queue,batch)+json.dumps(revision,sort_keys=True)).encode()).hexdigest()


def read_edition(queue):
    file=ROOT/"content/curriculum/tracks"/("lexical-"+queue["queue"]+".json")
    if not file.is_file() or file.is_symlink() or file.stat().st_size>8*1024*1024:
        raise ValueError("Reviewed edition is required")
    edited=json.loads(file.read_text("utf-8"))
    if set(edited)!={row[0] for batch in queue["batches"] for row in batch}:
        raise ValueError("Reviewed edition must cover the entire queue")
    return edited


def inspect_queue(name):
    queue,_=intake(name)
    stages=Counter()
    for batch in queue["batches"]:
        fingerprint=checkpoint(queue,batch)
        stored=(DIRECTORY/(fingerprint+".draft.json")).is_file()
        reviewed=(DIRECTORY/(fingerprint+".blind.json")).is_file()
        stages["cached" if stored and reviewed else "needsBlindReview" if stored else "notStarted"]+=1
    print(json.dumps(dict(queue=name,version=queue["version"],batches=len(queue["batches"]),stages=stages,
        termsByLevel=Counter(row[3] for batch in queue["batches"] for row in batch),allowsLearning=False)))


def blind_questions(batch, draft):
    if not SCHEMAS["LexicalBatch"].is_valid(draft) or blocked(json.dumps(draft,ensure_ascii=False)):
        raise ValueError("Rejected lexical structure")
    rng = random.Random(identity(batch))
    terms = [row[0] for row in batch]
    jobs = []
    for row, item in zip(batch,draft["items"]):
        if item["headword"] != row[0]:
            raise ValueError("Unexpected word order")
        for i, example in enumerate(item["examples"]):
            stem = re.sub(r"\b"+row[0]+r"\b","___",example["en"],flags=re.I)
            options = rng.sample(terms,len(terms))
            if stem.count("___") != 1:
                # An inflection may not be masked by the headword. Never send the answer or count a guess.
                stem = ""
            jobs.append((dict(stem=stem,cn=example["cn"] if stem else "",options=options),row[0],i,options.index(row[0])))
    rng.shuffle(jobs)
    return jobs


def examine(batch,draft,blind,seen):
    if blind is not None and not SCHEMAS["LexicalBlind"].is_valid(blind):
        raise ValueError("Invalid blind review")
    jobs = blind_questions(batch,draft)
    answers = {(word,i):(target,reply,bool(cloze["stem"])) for (cloze,word,i,target),reply in
               zip(jobs,blind["answers"] if blind is not None else [None]*len(jobs))}
    outcome = []
    for row,item in zip(batch,draft["items"]):
        word,pos,meaning,level,*_ = row
        reasons = []
        if word not in normalize(item["phrase"]).split() or not re.search("[一-鿿]",item["phraseCn"]):
            reasons.append("collocation")
        if word in seen:
            reasons.append("duplicate_term")
        words = []
        correct = measured = 0
        for i,example in enumerate(item["examples"]):
            en,cn = example["en"].strip(),example["cn"].strip()
            terms = normalize(en).split()
            if terms.count(word) != 1 or not en.endswith((".","?","!")) or not re.search("[一-鿿]",cn) or not cn.endswith(("。","？","！")):
                reasons.append("sentence")
            minimum,maximum = LIMITS[level]
            if len(re.findall(r"[A-Za-z]+(?:['’-][A-Za-z]+)*",en)) not in range(minimum,maximum+1):
                reasons.append("length")
            if normalize(en) in seen or normalize(cn) in seen:
                reasons.append("duplicate_example")
            seen.update([normalize(en),normalize(cn)])
            words.append(set(terms)-{word})
            if re.search("[A-Za-z]{2,}",cn):
                reasons.append("mixed_translation")
            target,answer,masked=answers[word,i]
            if not masked:
                reasons.append("unmasked")
                continue
            if answer is None:
                continue
            measured += 1
            if target == answer["choice"]:
                correct += 1
            else:
                reasons.append("choice")
            if not answer["natural"]:
                reasons.append("naturalness")
            if abs(LEVELS.index(answer["level"])-LEVELS.index(level))>1:
                reasons.append("difficulty")
        seen.add(word)
        if len(words[0]&words[1])/max(1,len(words[0]|words[1]))>0.6:
            reasons.append("near_duplicate")
        outcome.append(dict(headword=word,level=level,correct=correct,measured=measured,flags=sorted(set(reasons))))
    return outcome


async def invoke(provider,name,prompt,material):
    schema=CONTRACT["components"]["schemas"][name]
    fragments = 0
    def progress():
        nonlocal fragments
        fragments += 1
    start=time.monotonic()
    for attempt in range(2):
        if PAUSE.exists():
            raise InterruptedError
        request=Generation(prompt,(),progress,attempt)
        try:
            async with asyncio.timeout(140):
                data=await provider.generate(name,schema,material,[prompt],request)
            if SCHEMAS[name].is_valid(data):
                return dict(data=data,fragments=fragments,attempts=attempt+1,elapsedMs=round((time.monotonic()-start)*1000))
        except (TimeoutError,ConnectionError):
            continue
    raise ValueError("Inference failed")


def edited_batch(batch,edited):
    items=[]
    for word,*_ in batch:
        phrase,translation,examples,_=edited[word]
        items.append(dict(headword=word,phrase=phrase,phraseCn=translation,
                          examples=[dict(en=en,cn=cn) for en,cn in examples]))
    return dict(items=items)


def check_edits(name):
    """Offline authoring checks. No model, no guessed score and no editorial approval."""
    queue,seen=intake(name)
    edited=read_edition(queue)
    rows=[]
    cached=0
    for batch in queue["batches"]:
        revision=edited_batch(batch,edited)
        rows.extend(examine(batch,revision,None,seen))
        path=DIRECTORY/(edited_checkpoint(queue,batch,revision)+".blind.json")
        cached+=int(path.is_file() and not path.is_symlink())
    return dict(queue=name,version=queue["version"],terms=len(rows),examples=2*len(rows),
                termsByLevel=Counter(row["level"] for row in rows),
                flagged=[row for row in rows if row["flags"]],blindCacheFiles=cached,
                measured=0,loaded=False,status="PENDING_EDITORIAL_REVIEW",allowsLearning=False)


async def run(limit, review_edits=False, cached_only=False, name="pilot"):
    queue,seen=intake(name)
    if limit is None:
        limit=len(queue["batches"])
    if not 1<=limit<=len(queue["batches"]):
        raise ValueError("Invalid number of batches")
    rejected=[]
    results=[]
    observed_ms=0
    provider=None
    loaded=False
    edited=read_edition(queue) if review_edits else None
    if PROMPT["model"]!=QWEN["model"]:
        raise ValueError("Mismatched worker")
    async with AsyncExitStack() as stack:
        for index,batch in enumerate(queue["batches"][:limit],1):
            if PAUSE.exists() and not cached_only:
                break
            if len(batch)!=3 or len({row[0] for row in batch})!=3 or any(len(row)!=6 or not re.fullmatch("[a-z]{2,24}",row[0])
                                    or row[3] not in LEVELS or row[0] in seen for row in batch):
                raise ValueError("Invalid or repeated local targets")
            digest=checkpoint(queue,batch)
            revision=None
            reviewed=edited is not None
            if reviewed:
                revision=edited_batch(batch,edited)
                if any(not row[0]["stem"] for row in blind_questions(batch,revision)):
                    raise ValueError("Correct the missing headword before requesting review")
                digest=edited_checkpoint(queue,batch,revision)
            candidate=DIRECTORY/(digest+'.draft.json')
            review=DIRECTORY/(digest+'.blind.json')
            if any(p.is_symlink() or (p.exists() and (not p.is_file() or p.stat().st_size > 65536))
                   for p in (candidate,review)):
                raise ValueError("Invalid local checkpoint")
            hit=(reviewed or candidate.exists()) and review.exists()
            if not hit and cached_only:
                raise ValueError("Missing lexical checkpoint")
            if not hit and provider is None:
                await asyncio.to_thread(model_files)
                if PAUSE.exists():
                    break
                provider=await stack.enter_async_context(worker(batch=True))
                api=create_app(enabled=True,access=access(),provider=provider,timeout=90)
                await stack.enter_async_context(loopback(api))
                loaded=True
            try:
                if not reviewed and not candidate.exists():
                    draft=await invoke(provider,'LexicalBatch',PROMPT['author'],{"words":batch})
                    blind_questions(batch,draft['data'])
                    store(candidate,draft)
                draft={"data":revision,"elapsedMs":0} if reviewed else json.loads(candidate.read_text("utf-8"))
                questions=blind_questions(batch,draft['data'])
                if not review.exists():
                    answer=await invoke(provider,'LexicalBlind',PROMPT['blind'],{"questions":[q[0] for q in questions]})
                    store(review,answer)
                answer=json.loads(review.read_text("utf-8"))
                rows=examine(batch,draft['data'],answer['data'],seen)
                results.extend(rows)
                observed_ms += draft["elapsedMs"] + answer["elapsedMs"]
                print(json.dumps(dict(batch=index,cached=hit,ms=draft["elapsedMs"]+answer["elapsedMs"],
                  correct=sum(r["correct"] for r in rows),pending=sum(not r["flags"] for r in rows))),flush=True)
            except InterruptedError:
                break
            except (ValueError,KeyError,TypeError):
                rejected.append(index)
    summary=dict(queue=name,model=PROMPT["model"],version=PROMPT["prompt_version"],loaded=loaded,total=len(results),
                 edited=review_edits,measured=sum(row["measured"] for row in results),
                 correct=sum(row["correct"] for row in results),pending=sum(not row["flags"] for row in results),
                 flagged=[row for row in results if row["flags"]],rejectedBatches=rejected,
                 observedMs=observed_ms,paused=not cached_only and PAUSE.exists() and
                 len(results)+3*len(rejected)<limit*3,allowsLearning=False)
    print(json.dumps(summary),flush=True)
    return not rejected


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--queue",default="pilot")
    parser.add_argument("--limit",type=int)
    action=parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--inspect",action="store_true",help="Validate intake and count existing checkpoints offline")
    action.add_argument("--check-edits",action="store_true",help="Run local quality gates only. Never infer or grade")
    action.add_argument("--pause",action="store_true")
    action.add_argument("--resume",action="store_true")
    parser.add_argument("--review-edits",action="store_true")
    action.add_argument("--cached-only",action="store_true",help="Revalidate saved batches without starting inference")
    args=parser.parse_args()
    if not (args.resume or args.cached_only) and (args.review_edits or args.limit is not None):
        parser.error("--limit and --review-edits require --resume or --cached-only")
    if args.inspect:
        inspect_queue(args.queue)
    elif args.check_edits:
        summary=check_edits(args.queue)
        print(json.dumps(summary))
        raise SystemExit(1 if summary["flagged"] else 0)
    else:
        secured()
        if args.pause:
            PAUSE.touch(exist_ok=True)
            raise SystemExit(0)
        intake(args.queue)
        if args.resume and PAUSE.exists():
            PAUSE.unlink()
        raise SystemExit(0 if asyncio.run(run(args.limit,args.review_edits,args.cached_only,args.queue)) else 1)
